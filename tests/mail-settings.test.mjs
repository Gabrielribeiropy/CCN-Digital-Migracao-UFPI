import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decryptAppPassword, encryptAppPassword, mailSettings, normalizeAppPassword, readPanelMailAccount, savePanelMailAccount, deletePanelMailAccount } from '../api/_lib/institutional-mail.mjs';
import { councilMailContent, readCouncilMailSettings, saveCouncilMailSettings } from '../api/_lib/council-mail.mjs';

// Armazenamento em memória no lugar do Redis da Vercel, como nos testes do autenticador.
function withMemoryStore(run, extraEnv = {}) {
  return async () => {
    const names = ['CCN_MFA_ENCRYPTION_KEY', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'DATABASE_URL', 'REDIS_URL', 'CCN_SMTP_HOST', 'CCN_SMTP_PORT', 'CCN_SMTP_USER', 'CCN_SMTP_PASSWORD', 'CCN_SMTP_FROM'];
    const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
    const originalFetch = globalThis.fetch;
    const records = new Map();
    for (const name of names) delete process.env[name];
    Object.assign(process.env, { CCN_MFA_ENCRYPTION_KEY: 'e'.repeat(64), KV_REST_API_URL: 'https://example.invalid/redis', KV_REST_API_TOKEN: 'test-only', ...extraEnv });
    globalThis.fetch = async (_url, options) => {
      const [operation, ...args] = JSON.parse(options.body);
      let result = null;
      if (operation === 'SET') { records.set(args[0], args[1]); result = 'OK'; }
      else if (operation === 'GET') result = records.get(args[0]) ?? null;
      else if (operation === 'DEL') result = Number(records.delete(args[0]));
      return { ok: true, json: async () => ({ result }) };
    };
    try { await run(records); }
    finally {
      globalThis.fetch = originalFetch;
      for (const name of names) { if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name]; }
    }
  };
}

test('senha de app aceita espaços do Google e exige 16 caracteres', () => {
  assert.equal(normalizeAppPassword('abcd efgh ijkl mnop'), 'abcdefghijklmnop');
  assert.equal(normalizeAppPassword('curta'), null);
  assert.equal(normalizeAppPassword('abcd-efgh-ijkl-mnop'), null);
});

test('senha de app fica criptografada e só abre com a chave do servidor', withMemoryStore(async () => {
  const encrypted = encryptAppPassword('abcdefghijklmnop');
  assert.doesNotMatch(encrypted, /abcdefghijklmnop/);
  assert.equal(decryptAppPassword(encrypted), 'abcdefghijklmnop');
  assert.throws(() => decryptAppPassword(encrypted, { CCN_MFA_ENCRYPTION_KEY: 'f'.repeat(64) }));
}));

test('conta ligada no painel tem prioridade sobre a do servidor e pode ser desligada', withMemoryStore(async records => {
  assert.equal((await mailSettings())?.source, 'server');
  await assert.rejects(savePanelMailAccount('sem-arroba', 'abcdefghijklmnop'), /16 caracteres/);
  await savePanelMailAccount('CCN@ufpi.edu.br', 'abcd efgh ijkl mnop');
  assert.ok(![...records.values()].some(value => value.includes('abcdefghijklmnop')));
  assert.equal((await readPanelMailAccount()).senderEmail, 'ccn@ufpi.edu.br');
  const settings = await mailSettings();
  assert.deepEqual({ source: settings.source, host: settings.host, port: settings.port, user: settings.user, password: settings.password }, { source: 'panel', host: 'smtp.gmail.com', port: 465, user: 'ccn@ufpi.edu.br', password: 'abcdefghijklmnop' });
  await deletePanelMailAccount();
  assert.equal((await mailSettings())?.source, 'server');
}, { CCN_SMTP_HOST: 'smtp.example.org', CCN_SMTP_PORT: '587', CCN_SMTP_USER: 'conta', CCN_SMTP_PASSWORD: 'segredo', CCN_SMTP_FROM: 'ccn@example.org' }));

test('sem conta no painel nem no servidor, o e-mail fica desligado', withMemoryStore(async () => {
  assert.equal(await mailSettings(), null);
}));

test('aviso do Conselho lista mandatos com prazo e link do painel', () => {
  const content = councilMailContent([
    { id: 'a', name: 'Ana Silva', sector: 'Matemática', role: 'Titular', endDate: '2026-12-07', daysLeft: 7 },
    { id: 'b', name: 'Bruno Lima', sector: 'Física', role: '', endDate: '2026-12-30', daysLeft: 30 },
  ], 'https://ccndigital.ufpi.br/');
  assert.equal(content.title, 'Mandatos do Conselho perto do fim');
  assert.deepEqual(content.items, ['Ana Silva — Matemática (Titular) · faltam 7 dias · 07/12/2026', 'Bruno Lima — Física · faltam 30 dias · 30/12/2026']);
  assert.equal(content.action.url, 'https://ccndigital.ufpi.br/admin');
  assert.equal(councilMailContent([{ id: 'c', name: 'Caio', sector: 'Química', endDate: '2026-12-01', daysLeft: 0 }], '').action, null);
});

test('avisos do Conselho vão só para o e-mail oficial do CCN, que é obrigatório para ligar', withMemoryStore(async () => {
  await assert.rejects(saveCouncilMailSettings({ enabled: true, officialEmail: '' }), /e-mail oficial/);
  await assert.rejects(saveCouncilMailSettings({ enabled: true, officialEmail: 'sem-arroba' }), /e-mail oficial/);
  await saveCouncilMailSettings({ enabled: false, officialEmail: '' });
  assert.equal((await readCouncilMailSettings()).enabled, false);
  await saveCouncilMailSettings({ enabled: true, officialEmail: 'CCN@ufpi.edu.br' });
  const settings = await readCouncilMailSettings();
  assert.deepEqual({ enabled: settings.enabled, officialEmail: settings.officialEmail }, { enabled: true, officialEmail: 'ccn@ufpi.edu.br' });
  assert.equal('extraEmail' in settings, false);
}));
