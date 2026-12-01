import { currentAdmin } from '../admin-auth.mjs';
import { limitAdminRequest, sameOrigin } from '../admin-request.mjs';
import { logActivity } from '../admin-users.mjs';
import { readCouncilMailSettings, saveCouncilMailSettings, sendCouncilMail } from '../council-mail.mjs';
import { createInstitutionalMailer, deletePanelMailAccount, mailSettings, savePanelMailAccount } from '../institutional-mail.mjs';

// Explica a falha do Gmail sem expor detalhes técnicos da conta.
function connectionError(error) {
  const code = String(error?.code || '');
  const text = String(error?.message || '');
  if (code === 'EAUTH' || /535|Username and Password not accepted|Invalid login/i.test(text)) return 'O Google recusou o acesso. Confira o e-mail e gere uma nova senha de app (a verificação em duas etapas precisa estar ativa).';
  if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ECONNREFUSED', 'ENOTFOUND'].includes(code)) return 'O servidor não conseguiu falar com o Gmail. A rede da hospedagem pode estar bloqueando a porta 465; avise a TI.';
  return 'Não foi possível conectar à conta de e-mail. Confira os dados e tente de novo.';
}

async function testConnection() {
  const mailer = await createInstitutionalMailer();
  try { await mailer.verify(); return { connected: true }; }
  catch (error) { return { connected: false, error: connectionError(error) }; }
  finally { mailer.close(); }
}

const councilMessages = {
  off: 'Os avisos do Conselho por e-mail estão desligados.',
  'mail-off': 'Ligue primeiro os e-mails automáticos.',
  busy: 'Um envio já está em andamento. Aguarde alguns minutos.',
  nothing: 'Nenhum aviso novo para enviar. Cada mandato gera um e-mail quando faltam 30 dias e outro quando faltam 7.',
  'no-recipients': 'Informe o e-mail oficial do CCN e clique em “Salvar avisos”.',
  failed: 'Os e-mails não saíram. Clique em “Testar de novo” para conferir a conta.',
};

async function status() {
  const settings = await mailSettings();
  const council = await readCouncilMailSettings();
  return {
    account: settings ? { senderEmail: settings.from, source: settings.source } : null,
    keyReady: /^[a-f0-9]{64}$/i.test(process.env.CCN_MFA_ENCRYPTION_KEY || ''),
    council,
  };
}

export default async function handler(request, response) {
  response.setHeader('cache-control', 'no-store');
  const actor = await currentAdmin(request);
  if (actor?.role !== 'admin') return response.status(403).json({ error: 'Acesso reservado ao administrador.' });
  try {
    if (request.method === 'GET') return response.status(200).json(await status());
    if (request.method !== 'POST') return response.status(405).json({ error: 'Método não permitido.' });
    if (!sameOrigin(request)) return response.status(403).json({ error: 'Origem não permitida.' });
    const attempt = await limitAdminRequest(request, 'mail', 30, 3600);
    if (!attempt.allowed) return response.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    const action = request.body?.action;
    if (action === 'connect') {
      if (!/^[a-f0-9]{64}$/i.test(process.env.CCN_MFA_ENCRYPTION_KEY || '')) return response.status(503).json({ error: 'A chave privada do servidor não está configurada. Avise o suporte técnico.' });
      try { await savePanelMailAccount(request.body?.senderEmail, request.body?.appPassword); }
      catch (error) { return response.status(400).json({ error: error.message }); }
      await logActivity(actor.id || null, 'mail.connect');
      return response.status(200).json({ ...await status(), ...await testConnection() });
    }
    if (action === 'test') {
      if (!await mailSettings()) return response.status(409).json({ error: 'Ligue primeiro os e-mails automáticos.' });
      return response.status(200).json(await testConnection());
    }
    if (action === 'disable') {
      await deletePanelMailAccount();
      await logActivity(actor.id || null, 'mail.disable');
      return response.status(200).json(await status());
    }
    if (action === 'council') {
      try { await saveCouncilMailSettings({ enabled: request.body?.enabled === true, officialEmail: request.body?.officialEmail }); }
      catch (error) { return response.status(400).json({ error: error.message }); }
      await logActivity(actor.id || null, 'mail.council');
      return response.status(200).json(await status());
    }
    if (action === 'council-send') {
      const result = await sendCouncilMail();
      const message = result.status === 'sent'
        ? `Aviso enviado ao e-mail oficial do CCN: ${result.items} ${result.items === 1 ? 'mandato' : 'mandatos'}.`
        : councilMessages[result.status];
      return response.status(200).json({ ...result, message, ...await status() });
    }
    return response.status(400).json({ error: 'Ação inválida.' });
  } catch (error) {
    console.error('[admin/mail]', error instanceof Error ? error.message : error);
    return response.status(503).json({ error: 'Não foi possível concluir agora. Tente de novo em instantes.' });
  }
}
