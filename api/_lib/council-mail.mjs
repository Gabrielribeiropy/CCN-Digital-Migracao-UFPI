import { createHash, randomUUID } from 'node:crypto';
import { readConfig } from './config-store.mjs';
import { councilNotifications } from './council-notifications.mjs';
import { createInstitutionalMailer, institutionalMessage, mailAvailable } from './institutional-mail.mjs';
import { acquireLease, getJson, releaseLease, setExpiring, setJson } from './kv-store.mjs';

// Avisos de fim de mandato por e-mail: um resumo quando faltam 30 dias e outro quando faltam 7.
// Vão só para o e-mail oficial do CCN cadastrado em Configurações › E-mails.
// Cada aviso sai uma única vez por etapa; o painel continua mostrando tudo no sino.
const SETTINGS_KEY = 'ccn-admin:mail:council';
const LEASE_KEY = 'ccn-admin:mail:council:lease';
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export async function readCouncilMailSettings() {
  const stored = await getJson(SETTINGS_KEY).catch(() => null);
  return { enabled: stored?.enabled !== false, officialEmail: stored?.officialEmail || '', lastRun: stored?.lastRun || null, lastResult: stored?.lastResult || null };
}

export async function saveCouncilMailSettings(input) {
  const officialEmail = String(input?.officialEmail || '').trim().toLowerCase();
  if (officialEmail && (!EMAIL.test(officialEmail) || officialEmail.length > 254)) throw new Error('Confira o e-mail oficial do CCN.');
  const enabled = input?.enabled !== false;
  if (enabled && !officialEmail) throw new Error('Informe o e-mail oficial do CCN para receber os avisos.');
  const current = await readCouncilMailSettings();
  await setJson(SETTINGS_KEY, { ...current, enabled, officialEmail });
}

async function recordRun(lastResult) {
  const current = await readCouncilMailSettings();
  await setJson(SETTINGS_KEY, { ...current, lastRun: new Date().toISOString(), lastResult });
}


const stage = item => (item.daysLeft <= 7 ? 7 : 30);
const sentKey = item => `ccn-admin:council-mail:v1:${createHash('sha256').update(item.id).digest('hex')}:${stage(item)}`;
const formatDate = value => value.split('-').reverse().join('/');
const daysText = days => (days === 0 ? 'termina hoje' : days === 1 ? 'termina amanhã' : `faltam ${days} dias`);

export function councilMailContent(items, origin = process.env.CCN_PUBLIC_ORIGIN) {
  return {
    title: items.length === 1 ? 'Mandato do Conselho perto do fim' : 'Mandatos do Conselho perto do fim',
    paragraphs: [items.length === 1 ? 'Este mandato do Conselho Departamental termina em breve:' : 'Estes mandatos do Conselho Departamental terminam em breve:'],
    items: items.map(item => `${item.name} — ${item.sector}${item.role ? ` (${item.role})` : ''} · ${daysText(item.daysLeft)} · ${formatDate(item.endDate)}`),
    action: origin ? { label: 'Abrir o painel', url: `${origin.replace(/\/$/, '')}/admin` } : null,
    note: 'Atualize a composição em Conselho Departamental quando houver nova designação.',
    footer: 'Aviso automático do painel CCN Digital para o e-mail oficial do CCN. Um administrador pode desligar estes e-mails em Configurações › E-mails.',
  };
}

// Envia os avisos que ainda não saíram. Usado pelo servidor da VPS (de hora em hora) e pelo botão do painel.
export async function sendCouncilMail(now = new Date()) {
  const settings = await readCouncilMailSettings();
  if (!settings.enabled) return { status: 'off' };
  if (!await mailAvailable()) return { status: 'mail-off' };
  const token = randomUUID();
  if (!await acquireLease(LEASE_KEY, token, 300)) return { status: 'busy' };
  try {
    const config = await readConfig();
    const active = councilNotifications(config.council?.members || [], now);
    const sent = await Promise.all(active.map(item => getJson(sentKey(item))));
    const pending = active.filter((_, index) => !sent[index]);
    if (!pending.length) { await recordRun({ status: 'nothing', items: 0, recipients: 0 }); return { status: 'nothing', items: 0, recipients: 0 }; }
    const recipients = EMAIL.test(settings.officialEmail) ? [{ name: '', email: settings.officialEmail }] : [];
    if (!recipients.length) { await recordRun({ status: 'no-recipients', items: pending.length, recipients: 0 }); return { status: 'no-recipients', items: pending.length, recipients: 0 }; }
    const content = councilMailContent(pending);
    const mailer = await createInstitutionalMailer();
    let delivered = 0;
    try {
      for (const person of recipients) {
        try {
          await mailer.send({ to: person.email, subject: `${content.title} — CCN Digital`, ...institutionalMessage({ ...content, name: person.name }), headers: { 'X-Auto-Response-Suppress': 'All' } });
          delivered++;
        } catch (error) { console.error('[council-mail]', error instanceof Error ? error.message : error); }
      }
    } finally { mailer.close(); }
    if (!delivered) { await recordRun({ status: 'failed', items: pending.length, recipients: 0 }); return { status: 'failed', items: pending.length, recipients: 0 }; }
    await Promise.all(pending.map(item => setExpiring(sentKey(item), JSON.stringify({ sentAt: new Date().toISOString() }), (item.daysLeft + 3) * 86400)));
    const result = { status: 'sent', items: pending.length, recipients: delivered };
    await recordRun(result);
    return result;
  } finally { await releaseLease(LEASE_KEY, token).catch(() => {}); }
}
