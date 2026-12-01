import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { query, transaction } from './postgres-store.mjs';
import { mailAvailable, sendInstitutionalMail } from './institutional-mail.mjs';

export const ADMIN_AREAS = ['home', 'pages', 'services', 'restricted', 'council', 'news', 'settings'];
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function passwordHash(password) {
  const salt = randomBytes(24).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

function passwordValid(password, encoded) {
  const [salt, expected] = String(encoded || '').split(':');
  if (!/^[a-f0-9]{48}$/i.test(salt || '') || !/^[a-f0-9]{128}$/i.test(expected || '')) return false;
  const actual = scryptSync(password, salt, 64);
  return timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}

const publicFields = 'id, name, username, email, sector, role, areas, active, password_hash IS NOT NULL AS ready, created_at';
const cleanUser = row => ({ id: row.id, name: row.name, username: row.username, email: row.email, sector: row.sector, role: row.role, areas: row.areas, active: row.active, ready: row.ready, createdAt: row.created_at });

export async function listUsers() {
  const { rows } = await query(`SELECT ${publicFields} FROM ccn_admin_users ORDER BY name`);
  return rows.map(cleanUser);
}

export async function findUserById(id) {
  const { rows } = await query('SELECT id, username, role, areas, active, auth_version FROM ccn_admin_users WHERE id = $1', [id]);
  return rows[0] || null;
}

export async function findOwnProfile(id) {
  const { rows } = await query('SELECT name, username, email, sector FROM ccn_admin_users WHERE id=$1 AND active=TRUE', [id]);
  return rows[0] || null;
}

export async function changeOwnPassword(id, currentPassword, newPassword) {
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 1024 || typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 256) {
    throw new Error('Informe a senha atual e uma nova senha de 12 a 256 caracteres.');
  }
  return transaction(async q => {
    const { rows } = await q('SELECT password_hash FROM ccn_admin_users WHERE id=$1 AND active=TRUE FOR UPDATE', [id]);
    if (!rows[0]?.password_hash || !passwordValid(currentPassword, rows[0].password_hash)) return false;
    await q('UPDATE ccn_admin_users SET password_hash=$2, auth_version=auth_version+1, updated_at=NOW() WHERE id=$1', [id, passwordHash(newPassword)]);
    return true;
  });
}

export async function findMailUserById(id) {
  const { rows } = await query('SELECT id, name, username, email, active, password_hash IS NOT NULL AS ready FROM ccn_admin_users WHERE id=$1', [id]);
  return rows[0] || null;
}

export async function authenticateUser(identifier, password) {
  if (!process.env.DATABASE_URL) return null;
  const { rows } = await query('SELECT id, username, role, areas, active, auth_version, password_hash FROM ccn_admin_users WHERE lower(username) = lower($1) OR lower(email) = lower($1) LIMIT 1', [identifier]);
  const user = rows[0];
  if (!user?.active || !user.password_hash || !passwordValid(password, user.password_hash)) return null;
  return { id: user.id, username: user.username, role: user.role, areas: user.areas, authVersion: user.auth_version };
}

// Erro de preenchimento: a mensagem é segura para mostrar a quem está cadastrando.
export class UserInputError extends Error {}

export function validateUser(input) {
  const name = String(input?.name || '').trim().slice(0, 160);
  const username = String(input?.username || '').trim().toLowerCase();
  const email = String(input?.email || '').trim().toLowerCase();
  const sector = String(input?.sector || '').trim().slice(0, 100);
  const role = String(input?.role || 'viewer');
  const areas = [...new Set(Array.isArray(input?.areas) ? input.areas.filter(x => ADMIN_AREAS.includes(x)) : [])];
  if (name.length < 2) throw new UserInputError('Confira o nome completo.');
  if (!EMAIL.test(email) || email.length > 254) throw new UserInputError('Confira o e-mail.');
  if (!/^[a-z0-9._-]{3,80}$/.test(username)) throw new UserInputError('Confira o nome de usuário: de 3 a 80 caracteres, só letras sem acento, números, ponto, hífen ou sublinhado.');
  if (sector.length < 2) throw new UserInputError('Confira o setor.');
  if (!['admin', 'editor', 'viewer'].includes(role)) throw new UserInputError('Confira o perfil.');
  if ([process.env.CCN_ADMIN_USERNAME, process.env.CCN_DEVELOPER_USERNAME].filter(Boolean).some(value => value.toLowerCase() === username)) throw new UserInputError('Este nome de usuário está reservado.');
  if (role === 'editor' && !areas.length) throw new UserInputError('Selecione ao menos uma área para o editor.');
  return { name, username, email, sector, role, areas: role === 'admin' ? ADMIN_AREAS : areas };
}

export async function createUser(input) {
  const user = validateUser(input);
  const id = randomUUID();
  await query('INSERT INTO ccn_admin_users (id, name, username, email, sector, role, areas) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, user.name, user.username, user.email, user.sector, user.role, user.areas]);
  return id;
}

export async function updateUser(id, input) {
  const user = validateUser(input);
  const { rows } = await query("SELECT count(*)::integer AS total FROM ccn_admin_users WHERE role='admin' AND active=TRUE AND id<>$1", [id]);
  if ((user.role !== 'admin' || input.active === false) && rows[0].total === 0) {
    const { rows: target } = await query('SELECT role, active FROM ccn_admin_users WHERE id=$1', [id]);
    if (target[0]?.role === 'admin' && target[0]?.active) throw new UserInputError('Mantenha pelo menos um administrador ativo.');
  }
  const { rowCount } = await query('UPDATE ccn_admin_users SET name=$2, username=$3, email=$4, sector=$5, role=$6, areas=$7, active=$8, auth_version=auth_version+1, updated_at=NOW() WHERE id=$1', [id, user.name, user.username, user.email, user.sector, user.role, user.areas, input.active !== false]);
  return rowCount === 1;
}

// Exclusão definitiva. Mantém pelo menos um administrador ativo; tokens saem junto (ON DELETE CASCADE).
export async function deleteUser(id) {
  return transaction(async q => {
    const { rows } = await q('SELECT role, active FROM ccn_admin_users WHERE id=$1 FOR UPDATE', [id]);
    if (!rows[0]) return false;
    if (rows[0].role === 'admin' && rows[0].active) {
      const { rows: others } = await q("SELECT count(*)::integer AS total FROM ccn_admin_users WHERE role='admin' AND active=TRUE AND id<>$1", [id]);
      if (others[0].total === 0) throw new UserInputError('Mantenha pelo menos um administrador ativo.');
    }
    const { rowCount } = await q('DELETE FROM ccn_admin_users WHERE id=$1', [id]);
    return rowCount === 1;
  });
}

// Redefinição completa (perdeu senha e autenticador): apaga a senha e encerra as sessões.
export async function clearUserPassword(id) {
  const { rowCount } = await query('UPDATE ccn_admin_users SET password_hash=NULL, auth_version=auth_version+1, updated_at=NOW() WHERE id=$1 AND active=TRUE', [id]);
  return rowCount === 1;
}

// Troca de e-mail confirmada pelo link enviado ao endereço novo.
export async function updateUserEmail(id, email) {
  const { rowCount } = await query('UPDATE ccn_admin_users SET email=$2, updated_at=NOW() WHERE id=$1 AND active=TRUE', [id, email]);
  return rowCount === 1;
}

// Encerra as sessões abertas sem mexer na senha; devolve a nova versão para a sessão que vier a seguir.
export async function revokeUserSessions(id) {
  const { rows } = await query('UPDATE ccn_admin_users SET auth_version=auth_version+1, updated_at=NOW() WHERE id=$1 AND active=TRUE RETURNING auth_version', [id]);
  return rows[0]?.auth_version ?? null;
}

function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }

export async function issueAccessToken(userId, purpose) {
  const token = randomBytes(32).toString('base64url');
  const duration = purpose === 'invite' ? 48 : 1;
  await transaction(async q => {
    await q('DELETE FROM ccn_admin_tokens WHERE user_id=$1 AND used_at IS NULL', [userId]);
    await q('INSERT INTO ccn_admin_tokens (token_hash,user_id,purpose,expires_at) VALUES ($1,$2,$3,NOW()+$4::integer * INTERVAL \'1 hour\')', [tokenHash(token), userId, purpose, duration]);
  });
  return token;
}

// Confere um link de senha sem gastá-lo (para saber se a tela precisa pedir o autenticador).
export async function readAccessToken(token) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{40,60}$/.test(token)) return null;
  const { rows } = await query('SELECT t.user_id, t.purpose FROM ccn_admin_tokens t JOIN ccn_admin_users u ON u.id=t.user_id WHERE t.token_hash=$1 AND t.used_at IS NULL AND t.expires_at>NOW() AND u.active=TRUE', [tokenHash(token)]);
  return rows[0] ? { userId: rows[0].user_id, purpose: rows[0].purpose } : null;
}

// Devolve o id da conta quando a senha foi definida; false se o link não vale mais.
export async function consumeAccessToken(token, password) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{40,60}$/.test(token)) return false;
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) throw new Error('Use uma senha de 12 a 256 caracteres.');
  return transaction(async q => {
    const { rows } = await q('SELECT user_id FROM ccn_admin_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>NOW() FOR UPDATE', [tokenHash(token)]);
    if (!rows[0]) return false;
    const result = await q('UPDATE ccn_admin_users SET password_hash=$2, auth_version=auth_version+1, updated_at=NOW() WHERE id=$1 AND active=TRUE', [rows[0].user_id, passwordHash(password)]);
    if (result.rowCount !== 1) return false;
    await q('UPDATE ccn_admin_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL', [rows[0].user_id]);
    return rows[0].user_id;
  });
}

export async function findRecoveryUser(email) {
  const { rows } = await query('SELECT id, name, username, email FROM ccn_admin_users WHERE lower(email)=lower($1) AND active=TRUE LIMIT 1', [email]);
  return rows[0] || null;
}

// kind 'token' = criar/redefinir senha; 'mfa' = trocar o autenticador com a própria senha.
export function accessLink(token, kind = 'token') {
  const origin = process.env.CCN_PUBLIC_ORIGIN;
  if (!origin || new URL(origin).protocol !== 'https:') throw new UserInputError('O endereço público do painel ainda não foi configurado no servidor. Avise o suporte técnico.');
  return `${origin.replace(/\/$/, '')}/admin#${kind}=${encodeURIComponent(token)}`;
}

export async function sendAccessEmail(user, purpose, token) {
  const url = accessLink(token);
  const invite = purpose === 'invite';
  await sendInstitutionalMail(user.email, invite ? 'Convite para o painel CCN Digital' : 'Redefinição de senha — CCN Digital', {
    title: invite ? 'Seu acesso ao painel' : 'Redefinir sua senha',
    name: user.name,
    paragraphs: invite
      ? ['Você foi cadastrado no painel administrativo do aplicativo CCN Digital.', `Seu nome de usuário é ${user.username}. Clique no botão abaixo para criar sua senha. Depois, o painel vai pedir que você cadastre um aplicativo autenticador no celular.`]
      : ['Recebemos um pedido para redefinir a senha da sua conta no painel CCN Digital.', `Seu nome de usuário é ${user.username}. Clique no botão abaixo para escolher uma nova senha. Tenha o celular com o aplicativo autenticador em mãos: o código dele também será pedido.`],
    action: { label: invite ? 'Criar minha senha' : 'Escolher nova senha', url },
    note: `O link é pessoal e vale por ${invite ? '48 horas' : '1 hora'}. Não o encaminhe a outras pessoas.`,
  });
}

// Aviso opcional de alteração na conta: sem SMTP configurado, nada é enviado e a operação segue normalmente.
export async function notifyAccountChange(user, subject, content) {
  if (!user?.email) return false;
  if (!await mailAvailable()) return false;
  try { await sendInstitutionalMail(user.email, subject, { name: user.name, ...content }); return true; }
  catch (error) { console.error('[admin/mail]', error instanceof Error ? error.message : error); return false; }
}

export async function logActivity(actorId, action, targetId = null) {
  await query('INSERT INTO ccn_admin_activity (actor_id,action,target_id) VALUES ($1,$2,$3)', [actorId, action, targetId]);
}

export async function listActivity() {
  const { rows } = await query('SELECT a.action, a.created_at, a.actor_id, u.name AS actor_name FROM ccn_admin_activity a LEFT JOIN ccn_admin_users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 30');
  return rows.map(row => ({ action: row.action, actor: row.actor_name || (row.actor_id ? 'Usuário excluído' : 'Administrador principal'), at: row.created_at }));
}
