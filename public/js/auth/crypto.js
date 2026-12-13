// Criptografia com Web Crypto (nativa do navegador). Nada de senha em texto puro.
//  - PBKDF2-SHA256 (310 mil iterações) deriva da senha: um verificador (guardado) e
//    uma chave que cifra a chave de dados da usuária (nunca guardada).
//  - Chave de dados AES-GCM 256 cifra cada documento e arquivo da cuidadora.
//  - RSA-OAEP do administrador guarda uma cópia da chave de dados (para redefinir senha
//    sem perder os dados); a chave privada do admin fica cifrada com a senha dele.

const te = new TextEncoder(), td = new TextDecoder();
const C = crypto.subtle;
export const ITER = 310000;

export const b64 = (buf) => {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
};
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

export function cryptoAvailable() {
  try { return !!(crypto && crypto.subtle && crypto.getRandomValues); } catch { return false; }
}

/**
 * Deriva da senha: a prova (enviada ao servidor no login), o verificador (SHA-256 da prova,
 * guardado no servidor) e a chave de cifragem (nunca sai do aparelho).
 */
export async function derive(password, saltB64, iter = ITER) {
  const base = await C.importKey('raw', te.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await C.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: iter }, base, 512));
  const kek = await C.importKey('raw', bits.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const proof = bits.slice(0, 32);
  return { proof: b64(proof), verifier: b64(await C.digest('SHA-256', proof)), kek };
}

/** Abre a chave guardada (wrapped) com a chave derivada da senha. */
export const unwrap = (kek, wrapped) => aesDecrypt(kek, wrapped);

/** Comparação em tempo constante. */
export const sameStr = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};

export async function aesEncrypt(key, bytes) {
  const iv = rand(12);
  const ct = await C.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { iv: b64(iv), ct: b64(ct) };
}
export async function aesDecrypt(key, { iv, ct }) {
  return new Uint8Array(await C.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct)));
}

export const encryptJson = async (key, obj) => aesEncrypt(key, te.encode(JSON.stringify(obj)));
export const decryptJson = async (key, box) => JSON.parse(td.decode(await aesDecrypt(key, box)));

export const newDataKeyRaw = () => rand(32);
export const importDataKey = (raw) => C.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

/** Cria o pacote de senha: salt, verificador e a chave de dados cifrada pela senha. */
export async function passwordPack(password, dataKeyRaw) {
  const salt = b64(rand(16));
  const { verifier, kek } = await derive(password, salt);
  return { salt, iter: ITER, verifier, wrapped: await aesEncrypt(kek, dataKeyRaw) };
}

/** Confere a senha e devolve a chave de dados (bytes) ou null. */
export async function openPack(password, pack) {
  if (!pack?.salt) return null;
  const { verifier, kek } = await derive(password, pack.salt, pack.iter || ITER);
  if (!sameStr(verifier, pack.verifier)) return null;
  return pack.wrapped ? aesDecrypt(kek, pack.wrapped) : new Uint8Array(0);
}

// ---------- chaves do administrador ----------
const RSA = { name: 'RSA-OAEP', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };

export async function newAdminKeys(password) {
  const kp = await C.generateKey(RSA, true, ['encrypt', 'decrypt']);
  const spki = b64(await C.exportKey('spki', kp.publicKey));
  const pkcs8 = new Uint8Array(await C.exportKey('pkcs8', kp.privateKey));
  const pack = await passwordPack(password, pkcs8);
  return { publicKey: spki, pack };
}

export async function openAdminPrivate(password, pack) {
  const pkcs8 = await openPack(password, pack);
  if (!pkcs8) return null;
  return C.importKey('pkcs8', pkcs8, RSA, false, ['decrypt']);
}

export async function escrowFor(publicKeySpki, dataKeyRaw) {
  const pub = await C.importKey('spki', unb64(publicKeySpki), RSA, false, ['encrypt']);
  return b64(await C.encrypt({ name: 'RSA-OAEP' }, pub, dataKeyRaw));
}
export async function openEscrow(privateKey, escrow) {
  return new Uint8Array(await C.decrypt({ name: 'RSA-OAEP' }, privateKey, unb64(escrow)));
}

/** Senha temporária legível (sem caracteres ambíguos). */
export function tempPassword() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const r = rand(10);
  return [...r].map((x) => A[x % A.length]).join('').replace(/(.{5})/, '$1-');
}

export const sha256 = async (s) => b64(await C.digest('SHA-256', te.encode(s)));
