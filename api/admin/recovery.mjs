import { authenticateUser, findRecoveryUser, findUserById, issueAccessToken, sendAccessEmail, consumeAccessToken, logActivity, revokeUserSessions } from '../_lib/admin-users.mjs';
import { issueSession } from '../_lib/admin-auth.mjs';
import { checkMfaResetLink, consumeMfaResetLink, mfaIdentity, resetMfa } from '../_lib/admin-mfa.mjs';
import { sameOrigin, limitAdminRequest } from '../_lib/admin-request.mjs';
import { institutionalMailSettings, sendInstitutionalMail } from '../_lib/institutional-mail.mjs';

export function resetAvailable() {
  if (!process.env.DATABASE_URL || !process.env.CCN_PUBLIC_ORIGIN) return false;
  try {
    return new URL(process.env.CCN_PUBLIC_ORIGIN).protocol === 'https:';
  } catch { return false; }
}

export function recoveryAvailable() {
  if (!resetAvailable()) return false;
  try { institutionalMailSettings(); return true; }
  catch { return false; }
}

// Link gerado pelo administrador: só quem sabe a própria senha remove o autenticador antigo e cadastra outro.
async function mfaLinkReset(request, response) {
  const invalid = () => response.status(400).json({ error: 'Link inválido ou vencido. Peça outro ao administrador.' });
  const token = request.body?.token;
  const password = request.body?.password;
  if (typeof password !== 'string' || !password || password.length > 1024) return response.status(400).json({ error: 'Informe a sua senha.' });
  const userId = await checkMfaResetLink(token);
  if (!userId) return invalid();
  const user = await findUserById(userId);
  if (!user?.active) return invalid();
  if ((await authenticateUser(user.username, password))?.id !== user.id) return response.status(401).json({ error: 'Senha incorreta. Se não lembra a senha, use "Esqueci minha senha" na tela de login.' });
  if (await consumeMfaResetLink(token) !== user.id) return invalid();
  await resetMfa(mfaIdentity('user', user));
  const authVersion = await revokeUserSessions(user.id);
  if (authVersion === null) return invalid();
  await issueSession(request, response, user.role, { id: user.id, authVersion }, false, true);
  await logActivity(user.id, 'account.mfa.link-reset', user.id);
  return response.status(200).json({ mfaSetup: true });
}

export default async function handler(request, response) {
  response.setHeader('cache-control', 'no-store');
  if (request.method === 'GET') return response.status(200).json({ available: recoveryAvailable() });
  if (request.method !== 'POST') return response.status(405).json({ error: 'Método não permitido.' });
  if (!sameOrigin(request)) return response.status(403).json({ error: 'Origem não permitida.' });
  const action = request.body?.action;
  const linkAction = action === 'reset' || action === 'mfa-reset';
  if (linkAction ? !resetAvailable() : !recoveryAvailable()) return response.status(503).json({ error: linkAction ? 'Redefinição indisponível até a configuração do PostgreSQL e do endereço HTTPS.' : 'Recuperação por e-mail indisponível até a configuração do PostgreSQL e do e-mail institucional.' });
  try {
    const attempt = await limitAdminRequest(request, 'recovery', 5, 3600);
    if (!attempt.allowed) return response.status(429).json({ error: 'Muitas solicitações. Tente mais tarde.' });
    if (action === 'reset') {
      const ok = await consumeAccessToken(request.body?.token, request.body?.password);
      if (!ok) return response.status(400).json({ error: 'Link inválido ou vencido. Solicite outro.' });
      return response.status(200).json({ ok: true });
    }
    if (action === 'mfa-reset') return await mfaLinkReset(request, response);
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
