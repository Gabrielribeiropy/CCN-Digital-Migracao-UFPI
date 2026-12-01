import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { deleteKey, getJson, setExpiring, takeKey } from './kv-store.mjs';

// Links pessoais de uso único guardados no kv-store (sem migração de banco).
// Formato do link: <id da conta>.<segredo>. Um link por conta e por tipo: gerar outro cancela o anterior.
// Tipos: 'mfa' (trocar o autenticador com a própria senha) e 'email' (confirmar o novo e-mail).
const KINDS = new Set(['mfa', 'email']);
const linkKey = (kind, userId) => `ccn-admin:account-link:${kind}:${userId}`;
const digest = secret => createHash('sha256').update(secret).digest('hex');

function parse(kind, token) {
  if (!KINDS.has(kind)) throw new Error('Tipo de link inválido.');
  const match = typeof token === 'string' && /^([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/i.exec(token);
  return match ? { userId: match[1].toLowerCase(), secret: match[2] } : null;
}

export async function createAccountLink(kind, userId, hours, data = {}) {
  if (!KINDS.has(kind) || !/^[a-f0-9-]{36}$/i.test(userId)) throw new Error('Link inválido.');
  const id = userId.toLowerCase();
  const secret = randomBytes(32).toString('base64url');
  await setExpiring(linkKey(kind, id), JSON.stringify({ digest: digest(secret), data }), hours * 3600);
  return `${id}.${secret}`;
}

// Confere sem gastar: um erro de digitação da pessoa não invalida o link.
export async function checkAccountLink(kind, token) {
  const parsed = parse(kind, token);
  if (!parsed) return null;
  const record = await getJson(linkKey(kind, parsed.userId));
  if (!record?.digest) return null;
  const expected = Buffer.from(digest(parsed.secret));
  if (Buffer.byteLength(record.digest) !== expected.length || !timingSafeEqual(Buffer.from(record.digest), expected)) return null;
  return { userId: parsed.userId, data: record.data || {} };
}

// Consumo atômico: dois envios simultâneos do mesmo link não valem duas vezes.
export async function consumeAccountLink(kind, token) {
  const link = await checkAccountLink(kind, token);
  if (!link) return null;
  return (await takeKey(linkKey(kind, link.userId))) !== null ? link : null;
}

export async function discardAccountLink(kind, userId) { await deleteKey(linkKey(kind, userId)); }
