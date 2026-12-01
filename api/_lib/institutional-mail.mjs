import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { deleteKey, getJson, setJson } from './kv-store.mjs';

// Serviço de envio do painel: convites, recuperação de acesso e avisos do Conselho.
// A conta pode ser ligada no próprio painel (Gmail + senha de app, guardada criptografada)
// ou, como alternativa, pelas variáveis CCN_SMTP_* do servidor.
const PANEL_MAIL_KEY = 'ccn-admin:mail:gmail';
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function institutionalMailSettings(env = process.env) {
  const host = env.CCN_SMTP_HOST?.trim();
  const port = Number(env.CCN_SMTP_PORT || 587);
  const user = env.CCN_SMTP_USER?.trim();
  const password = env.CCN_SMTP_PASSWORD;
  const from = env.CCN_SMTP_FROM?.trim();
  if (!host || ![465, 587].includes(port) || !user || !password || !from || !EMAIL.test(from)) throw new Error('Conta SMTP institucional não configurada.');
  return { host, port, user, password, from, source: 'server' };
}

// Chave própria do e-mail, derivada da chave privada que a VPS já usa no autenticador.
function mailKey(env = process.env) {
  const value = env.CCN_MFA_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error('Chave privada do servidor não configurada.');
  return createHmac('sha256', Buffer.from(value, 'hex')).update('ccn-digital:mail-config:v1').digest();
}

export function encryptAppPassword(password, env = process.env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', mailKey(env), iv);
  const encrypted = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join(':');
}

export function decryptAppPassword(value, env = process.env) {
  const [version, iv, tag, encrypted] = String(value || '').split(':');
  if (version !== 'v1' || !iv || !tag || !encrypted) throw new Error('Configuração de e-mail inválida.');
  const decipher = createDecipheriv('aes-256-gcm', mailKey(env), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
}

export function normalizeAppPassword(value) {
  const password = String(value || '').replace(/\s+/g, '');
  return /^[a-z0-9]{16}$/i.test(password) ? password : null;
}

export async function readPanelMailAccount() {
  if (!process.env.CCN_MFA_ENCRYPTION_KEY) return null;
  try {
    const record = await getJson(PANEL_MAIL_KEY);
    return record?.senderEmail && record?.appPassword ? record : null;
  } catch { return null; }
}

export async function savePanelMailAccount(senderEmail, appPassword) {
  const email = String(senderEmail || '').trim().toLowerCase();
  const password = normalizeAppPassword(appPassword);
  if (!EMAIL.test(email) || email.length > 254 || !password) throw new Error('Informe o e-mail do CCN e uma senha de app do Google com 16 caracteres.');
  await setJson(PANEL_MAIL_KEY, { senderEmail: email, appPassword: encryptAppPassword(password), updatedAt: new Date().toISOString() });
}

export async function deletePanelMailAccount() { await deleteKey(PANEL_MAIL_KEY); }

// Conta ligada no painel tem prioridade; sem ela, vale a do servidor; sem nenhuma, null.
export async function mailSettings(env = process.env) {
  const panel = await readPanelMailAccount();
  if (panel) {
    try { return { host: 'smtp.gmail.com', port: 465, user: panel.senderEmail, password: decryptAppPassword(panel.appPassword, env), from: panel.senderEmail, source: 'panel' }; }
    catch { return null; }
  }
  try { return institutionalMailSettings(env); } catch { return null; }
}

export async function mailAvailable() { return Boolean(await mailSettings()); }

export async function createInstitutionalMailer(env = process.env) {
  const settings = await mailSettings(env);
  if (!settings) throw new Error('Conta de e-mail não configurada.');
  const { default: nodemailer } = await import('nodemailer');
  const transport = nodemailer.createTransport({ host: settings.host, port: settings.port, secure: settings.port === 465, requireTLS: settings.port === 587, auth: { user: settings.user, pass: settings.password }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 });
  return {
    verify: () => transport.verify(),
    send: async (message) => {
      const info = await transport.sendMail({ ...message, from: { name: 'CCN Digital', address: settings.from } });
      if (info.rejected?.length) throw new Error('O servidor de e-mail rejeitou um destinatário.');
      return info;
    },
    close: () => transport.close(),
  };
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

// Monta a mensagem do painel em HTML (com versão em texto) no padrão visual do CCN Digital.
export function institutionalMessage({ title, name, paragraphs = [], items = [], action = null, code = null, note = '', footer = 'Se você não fez esta solicitação, ignore esta mensagem ou avise a coordenação do CCN.' }) {
  const greeting = name ? `Olá, ${String(name).split(' ')[0]}.` : 'Olá.';
  const text = [greeting, '', ...paragraphs.flatMap(line => [line, '']),
    ...(items.length ? [...items.map(item => `• ${item}`), ''] : []),
    ...(code ? [`Código: ${code}`, ''] : []),
    ...(action ? [`${action.label}: ${action.url}`, ''] : []),
    ...(note ? [note, ''] : []),
    footer, '', 'CCN Digital · Centro de Ciências da Natureza · UFPI'].join('\n');
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3f7fb;font-family:Segoe UI,Arial,sans-serif;color:#142b42">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f7fb;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dce7f0;border-radius:14px;overflow:hidden">
<tr><td style="background:#082b50;border-bottom:3px solid #22adb0;padding:18px 24px;color:#ffffff;font-size:15px;font-weight:700;letter-spacing:.02em">CCN Digital <span style="font-weight:400;color:#b9cde0">· Painel administrativo</span></td></tr>
<tr><td style="padding:26px 24px 8px"><h1 style="margin:0 0 14px;font-size:21px;color:#082b50">${escapeHtml(title)}</h1>
<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${escapeHtml(greeting)}</p>
${paragraphs.map(line => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${escapeHtml(line)}</p>`).join('\n')}
${items.length ? `<ul style="margin:0 0 14px;padding-left:20px;font-size:15px;line-height:1.6">${items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
${code ? `<p style="margin:18px 0;text-align:center"><span style="display:inline-block;padding:12px 22px;border:1px solid #dce7f0;border-radius:10px;background:#f3f7fb;font:700 30px/1 Consolas,monospace;letter-spacing:.3em;color:#082b50">${escapeHtml(code)}</span></p>` : ''}
${action ? `<p style="margin:20px 0;text-align:center"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:13px 24px;border-radius:10px;background:#075ba9;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none">${escapeHtml(action.label)}</a></p><p style="margin:0 0 12px;font-size:12px;line-height:1.5;color:#60748a;word-break:break-all">Se o botão não abrir, copie este endereço: ${escapeHtml(action.url)}</p>` : ''}
${note ? `<p style="margin:0 0 12px;padding:10px 12px;border-radius:9px;background:#fff8e6;font-size:13px;line-height:1.5;color:#6b4e00">${escapeHtml(note)}</p>` : ''}
</td></tr>
<tr><td style="padding:14px 24px 22px;border-top:1px solid #dce7f0;font-size:12px;line-height:1.5;color:#60748a">${escapeHtml(footer)}<br>CCN Digital · Centro de Ciências da Natureza · UFPI</td></tr>
</table></td></tr></table></body></html>`;
  return { html, text };
}

export async function sendInstitutionalMail(to, subject, content) {
  const mailer = await createInstitutionalMailer();
  try { await mailer.send({ to, subject, ...institutionalMessage(content), headers: { 'X-Auto-Response-Suppress': 'All' } }); }
  finally { mailer.close(); }
}
