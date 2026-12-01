import { authenticateUser, findMailUserById, findRecoveryUser, findUserById, issueAccessToken, sendAccessEmail, consumeAccessToken, logActivity, notifyAccountChange, readAccessToken, revokeUserSessions, updateUserEmail } from '../_lib/admin-users.mjs';
import { issueSession } from '../_lib/admin-auth.mjs';
import { mfaIdentity, readMfaSecret, resetMfa, useBackupCode, verifyTotp } from '../_lib/admin-mfa.mjs';
import { checkAccountLink, consumeAccountLink } from '../_lib/account-links.mjs';
import { sameOrigin, limitAdminRequest } from '../_lib/admin-request.mjs';
import { mailAvailable, sendInstitutionalMail } from '../_lib/institutional-mail.mjs';

export function resetAvailable() {
  if (!process.env.DATABASE_URL || !process.env.CCN_PUBLIC_ORIGIN) return false;
  try {
    return new URL(process.env.CCN_PUBLIC_ORIGIN).protocol === 'https:';
  } catch { return false; }
}

export async function recoveryAvailable() {
  return resetAvailable() && await mailAvailable();
}

// Link gerado pelo administrador: só quem sabe a própria senha remove o autenticador antigo e cadastra outro.
async function mfaLinkReset(request, response) {
  const invalid = () => response.status(400).json({ error: 'Link inválido ou vencido. Peça outro ao administrador.' });
  const token = request.body?.token;
  const password = request.body?.password;
  if (typeof password !== 'string' || !password || password.length > 1024) return response.status(400).json({ error: 'Informe a sua senha.' });
  const userId = (await checkAccountLink('mfa', token))?.userId;
  if (!userId) return invalid();
  const user = await findUserById(userId);
  if (!user?.active) return invalid();
  if ((await authenticateUser(user.username, password))?.id !== user.id) return response.status(401).json({ error: 'Senha incorreta. Se não lembra a senha, use "Esqueci minha senha" na tela de login.' });
  if ((await consumeAccountLink('mfa', token))?.userId !== user.id) return invalid();
  await resetMfa(mfaIdentity('user', user));
  const authVersion = await revokeUserSessions(user.id);
  if (authVersion === null) return invalid();
  await issueSession(request, response, user.role, { id: user.id, authVersion }, false, true);
  await logActivity(user.id, 'account.mfa.link-reset', user.id);
  return response.status(200).json({ mfaSetup: true });
}

// Link de nova senha: se a conta tem autenticador, o código também é pedido.
// Assim, quem só tem acesso ao e-mail da pessoa não consegue tomar a conta.
async function needsCode(userId) {
  return Boolean(await readMfaSecret(mfaIdentity('user', { id: userId })));
}

async function passwordReset(request, response) {
  const invalid = () => response.status(400).json({ error: 'Link inválido ou vencido. Solicite outro.' });
  const link = await readAccessToken(request.body?.token);
  if (!link) return invalid();
  if (link.purpose === 'reset' && await needsCode(link.userId)) {
    const identity = mfaIdentity('user', { id: link.userId });
    const code = String(request.body?.code || '').trim();
    const secret = await readMfaSecret(identity);
    if (!verifyTotp(secret, code) && !await useBackupCode(identity, code)) return response.status(400).json({ error: code ? 'Código do autenticador ou de recuperação inválido.' : 'Informe o código do autenticador.', codeRequired: true });
  }
  const userId = await consumeAccessToken(request.body?.token, request.body?.password);
  if (!userId) return invalid();
  await logActivity(userId, link.purpose === 'reset' ? 'recovery.reset' : 'account.invite.accepted', userId);
  if (link.purpose === 'reset') {
    await notifyAccountChange(await findMailUserById(userId), 'Sua senha foi redefinida — CCN Digital', {
      title: 'Senha redefinida',
      paragraphs: ['A senha da sua conta no painel CCN Digital acabou de ser redefinida por um link de acesso. As sessões abertas foram encerradas.'],
      note: 'Se não foi você, avise a coordenação do CCN imediatamente.',
    });
  }
  return response.status(200).json({ ok: true });
}

// Confirma a troca de e-mail feita pelo administrador: só vale quando o dono do e-mail novo abre o link.
async function emailConfirm(request, response) {
  const invalid = () => response.status(400).json({ error: 'Link inválido ou vencido. Peça ao administrador para salvar o e-mail de novo.' });
  const link = await consumeAccountLink('email', request.body?.token);
  if (!link?.data?.email) return invalid();
  const before = await findMailUserById(link.userId);
  if (!before?.active) return invalid();
  try { if (!await updateUserEmail(link.userId, link.data.email)) return invalid(); }
  catch (error) {
    if (error?.code === '23505') return response.status(409).json({ error: 'Este e-mail já está em uso por outra conta.' });
    throw error;
  }
  await logActivity(link.userId, 'account.email.confirmed', link.userId);
  await notifyAccountChange(before, 'E-mail da conta alterado — CCN Digital', {
    title: 'E-mail da conta alterado',
    paragraphs: [`O e-mail da conta ${before.username} no painel CCN Digital agora é ${link.data.email}. Avisos e recuperação de acesso passam a ir para esse endereço.`],
    note: 'Se você não reconhece esta alteração, avise a coordenação do CCN.',
  });
  return response.status(200).json({ ok: true, email: link.data.email });
}

export default async function handler(request, response) {
  response.setHeader('cache-control', 'no-store');
  if (request.method === 'GET') return response.status(200).json({ available: await recoveryAvailable() });
  if (request.method !== 'POST') return response.status(405).json({ error: 'Método não permitido.' });
  if (!sameOrigin(request)) return response.status(403).json({ error: 'Origem não permitida.' });
  const action = request.body?.action;
  const linkAction = ['reset', 'reset-check', 'mfa-reset', 'email-confirm'].includes(action);
  if (linkAction ? !resetAvailable() : !await recoveryAvailable()) return response.status(503).json({ error: linkAction ? 'Redefinição indisponível até a configuração do PostgreSQL e do endereço HTTPS.' : 'Recuperação por e-mail indisponível até a configuração do PostgreSQL e do e-mail institucional.' });
  try {
    // Só diz à tela se o link vale e se ela deve pedir o código; não gasta o link nem conta como tentativa.
    if (action === 'reset-check') {
      const link = await readAccessToken(request.body?.token);
      return response.status(200).json({ valid: Boolean(link), needsCode: Boolean(link && link.purpose === 'reset' && await needsCode(link.userId)) });
    }
    const attempt = await limitAdminRequest(request, 'recovery', 5, 3600);
    if (!attempt.allowed) return response.status(429).json({ error: 'Muitas solicitações. Tente mais tarde.' });
    if (action === 'reset') return await passwordReset(request, response);
    if (action === 'mfa-reset') return await mfaLinkReset(request, response);
    if (action === 'email-confirm') return await emailConfirm(request, response);
    if (!['password', 'username'].includes(action)) return response.status(400).json({ error: 'Solicitação inválida.' });
    const email = String(request.body?.email || '').trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return response.status(400).json({ error: 'Informe um e-mail válido.' });
    const user = await findRecoveryUser(email);
    if (user) {
      if (action === 'password') {
        const token = await issueAccessToken(user.id, 'reset');
        await sendAccessEmail(user, 'reset', token);
      } else {
        await sendInstitutionalMail(user.email, 'Seu usuário — CCN Digital', {
          title: 'Seu nome de usuário', name: user.name,
          paragraphs: ['Recebemos um pedido para lembrar o nome de usuário da sua conta no painel CCN Digital.', `Seu nome de usuário é: ${user.username}`],
        });
      }
      await logActivity(user.id, `recovery.${action}`, user.id);
    }
    return response.status(200).json({ ok: true, message: 'Se houver uma conta vinculada a este e-mail, você receberá as instruções.' });
  } catch (error) {
    if (error?.message?.startsWith('Use uma senha')) return response.status(400).json({ error: error.message });
    if (!linkAction) return response.status(200).json({ ok: true, message: 'Se houver uma conta vinculada a este e-mail, você receberá as instruções.' });
    return response.status(503).json({ error: 'Não foi possível processar agora. Tente mais tarde.' });
  }
}
