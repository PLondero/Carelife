// API do CareLife no Cloudflare Pages (Pages Functions + banco D1).
//
// Configuração no painel do Cloudflare (Pages > projeto > Settings):
//   Bindings  > D1 database   nome da variável: DB
//   Variables > SETUP_CODE    (secreta) código pedido UMA vez para criar o administrador
//
// O servidor nunca recebe senhas nem dados abertos:
//  - a senha vira, no aparelho, uma prova (PBKDF2) e uma chave de cifragem; só a prova é enviada
//    e o banco guarda apenas o SHA-256 dela (o "verificador");
//  - pacientes, registros e arquivos chegam já cifrados (AES-GCM) com a chave da cuidadora.
// Aqui ficam as regras de acesso: quem é administrador, quem está ativo, sessões e limites.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, role TEXT NOT NULL, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, phone TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'ativo', nonce TEXT NOT NULL, temp_pack TEXT, own_pack TEXT, changed_for TEXT,
    escrow TEXT, pubkey TEXT, contact TEXT DEFAULT '', created_at TEXT, updated_at TEXT, created_by TEXT,
    last_access TEXT, activated_for TEXT, activated_at TEXT, fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, uid TEXT NOT NULL, nonce TEXT NOT NULL, expires INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_uid ON sessions(uid)`,
  `CREATE TABLE IF NOT EXISTS docs (
    uid TEXT NOT NULL, col TEXT NOT NULL, id TEXT NOT NULL, date TEXT, body TEXT, seq INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (uid, col, id))`,
  `CREATE INDEX IF NOT EXISTS docs_seq ON docs(uid, seq)`,
  `CREATE INDEX IF NOT EXISTS docs_date ON docs(uid, col, date)`,
  `CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, uid TEXT NOT NULL, size INTEGER NOT NULL, chunks INTEGER NOT NULL, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS chunks (fid TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (fid, n))`,
];

const ITER = 310000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60e3;
const SESSION_MS = { short: 12 * 36e5, keep: 30 * 864e5, admin: 4 * 36e5 };
const MAX_DOC = 900_000; // bytes por documento (o limite do D1 é 2 MB por linha)
const MAX_FILE = 20 * 1024 * 1024;
const CHUNK = 1_000_000;
const SYNC_PAGE = 500;
const WINDOWED = new Set(['logs', 'reports']); // coleções com janela de dias na sincronização
const NAME_RE = /^[A-Za-z0-9_-]{1,80}$/;

// ---------------- utilidades ----------------
const te = new TextEncoder();
const b64 = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const sha256 = async (bytes) => b64(await crypto.subtle.digest('SHA-256', bytes));
const randId = (n = 18) => b64(crypto.getRandomValues(new Uint8Array(n))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const nowIso = () => new Date().toISOString();
const normEmail = (e) => String(e || '').trim().toLowerCase();
const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200;
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new HttpError(status, code, message); };

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

async function body(request, max = 2_000_000) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > max) fail(413, 'too_large', 'O conteúdo enviado é grande demais.');
  const text = await request.text();
  if (text.length > max) fail(413, 'too_large', 'O conteúdo enviado é grande demais.');
  try { return text ? JSON.parse(text) : {}; } catch { fail(400, 'bad_json', 'Pedido inválido.'); }
}

/** Confere a prova da senha contra um pacote { salt, iter, verifier, wrapped }. */
async function proofOk(proof, pack) {
  if (!pack?.verifier || typeof proof !== 'string' || proof.length > 100) return false;
  let raw;
  try { raw = unb64(proof); } catch { return false; }
  return same(await sha256(raw), pack.verifier);
}

function validPack(p, { wrapped = true } = {}) {
  return p && typeof p === 'object' && typeof p.salt === 'string' && p.salt.length <= 64 && typeof p.verifier === 'string' && p.verifier.length <= 64
    && Number.isInteger(p.iter) && p.iter >= 100000 && p.iter <= 5_000_000
    && (!wrapped || (p.wrapped && typeof p.wrapped.iv === 'string' && typeof p.wrapped.ct === 'string' && p.wrapped.ct.length < 8000));
}

const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/** Pacote de senha em uso: o definitivo (se criado para a senha temporária atual) ou o temporário. */
function currentPack(u) {
  if (u.role === 'admin') return { pack: parse(u.own_pack), mustChange: false };
  const own = parse(u.own_pack);
  if (own && u.changed_for === u.nonce) return { pack: own, mustChange: false };
  return { pack: parse(u.temp_pack), mustChange: true };
}

function publicUser(u) {
  const { mustChange } = currentPack(u);
  return { id: u.id, role: u.role, name: u.name, email: u.email, nonce: u.nonce, mustChange };
}

// ---------------- banco ----------------
let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  schemaReady = true;
}

const one = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
const run = (db, sql, ...args) => db.prepare(sql).bind(...args).run();
const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];

/** Senha errada: depois de MAX_FAILS seguidas, bloqueia por 15 minutos e encerra as sessões. */
async function countFail(db, u) {
  const fails = u.fails + 1;
  const lock = fails >= MAX_FAILS;
  await run(db, 'UPDATE users SET fails = ?, locked_until = ? WHERE id = ?', lock ? 0 : fails, lock ? Date.now() + LOCK_MS : 0, u.id);
  if (lock) await run(db, 'DELETE FROM sessions WHERE uid = ?', u.id);
}

// ---------------- sessão ----------------
async function newSession(db, u, keep) {
  const token = randId(32);
  const ms = u.role === 'admin' ? SESSION_MS.admin : keep ? SESSION_MS.keep : SESSION_MS.short;
  const expires = Date.now() + ms;
  await run(db, 'DELETE FROM sessions WHERE expires < ?', Date.now());
  await run(db, 'INSERT INTO sessions (token, uid, nonce, expires) VALUES (?, ?, ?, ?)', await sha256(te.encode(token)), u.id, u.nonce, expires);
  return { token, expires };
}

const STATUS_MSG = {
  bloqueado: 'Seu acesso está bloqueado. Fale com a Londero Company.',
  desativado: 'Seu acesso está desativado. Fale com a Londero Company.',
};

/** Usuária da sessão atual, ou erro 401 com o motivo. */
async function auth(db, request) {
  const h = request.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token || token.length > 100) fail(401, 'signed_out', 'Sua sessão terminou. Entre novamente.');
  const hash = await sha256(te.encode(token));
  const s = await one(db, 'SELECT * FROM sessions WHERE token = ?', hash);
  if (!s || s.expires < Date.now()) { if (s) await run(db, 'DELETE FROM sessions WHERE token = ?', hash); fail(401, 'signed_out', 'Sua sessão terminou. Entre novamente.'); }
  const u = await one(db, 'SELECT * FROM users WHERE id = ?', s.uid);
  if (!u) fail(401, 'signed_out', 'Sua sessão terminou. Entre novamente.');
  if (STATUS_MSG[u.status]) fail(401, 'blocked', STATUS_MSG[u.status]);
  if (u.nonce !== s.nonce) fail(401, 'reset', 'Sua senha foi redefinida. Entre com a senha nova.');
  u.sessionHash = hash;
  // último acesso (no máximo 1 gravação a cada 5 minutos)
  if (!u.last_access || Date.now() - Date.parse(u.last_access) > 5 * 60e3) {
    u.last_access = nowIso();
    await run(db, 'UPDATE users SET last_access = ? WHERE id = ?', u.last_access, u.id);
  }
  return u;
}

const needAdmin = (u) => { if (u.role !== 'admin') fail(403, 'permission_denied', 'Esta conta não tem permissão de administrador.'); };
const needCarer = (u) => {
  if (u.role !== 'cuidadora') fail(403, 'permission_denied', 'O administrador não acessa os registros das cuidadoras.');
  if (currentPack(u).mustChange) fail(403, 'must_change', 'Crie a sua senha definitiva antes de continuar.');
};

/** Sal falso e estável para e-mails inexistentes (não revela quem tem conta). */
async function fakeSalt(env, email) {
  const key = await crypto.subtle.importKey('raw', te.encode('carelife-salt:' + (env.SETUP_CODE || 'carelife')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64((await crypto.subtle.sign('HMAC', key, te.encode(email))).slice(0, 16));
}

// ---------------- rotas ----------------
const routes = [];
const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

route('GET', '/status', async ({ db }) => {
  const a = await one(db, "SELECT contact FROM users WHERE role = 'admin' LIMIT 1");
  return json({ configured: !!a, contact: a?.contact || '' });
});

route('POST', '/setup', async ({ db, env, request }) => {
  const b = await body(request);
  if (!env.SETUP_CODE) fail(503, 'setup_disabled', 'Falta configurar o SETUP_CODE no Cloudflare (Settings > Variables and Secrets).');
  if (!same(str(b.code, 200), env.SETUP_CODE)) fail(403, 'bad_code', 'O código de configuração está incorreto.');
  if (await one(db, "SELECT id FROM users WHERE role = 'admin'")) fail(409, 'exists', 'O administrador já foi configurado.');
  const email = normEmail(b.email);
  if (!okEmail(email)) fail(400, 'email', 'Confira o e-mail: ele parece incompleto.');
  if (!validPack(b.pack) || typeof b.publicKey !== 'string' || b.publicKey.length > 2000) fail(400, 'invalid_argument', 'Pedido inválido.');
  const t = nowIso();
  await run(db, `INSERT INTO users (id, role, email, name, status, nonce, own_pack, pubkey, contact, created_at, updated_at)
    VALUES ('admin', 'admin', ?, ?, 'ativo', ?, ?, ?, ?, ?, ?)`, email, str(b.name) || 'Administrador', randId(9), JSON.stringify(b.pack), b.publicKey, str(b.contact), t, t);
  return json({ ok: true });
});

route('POST', '/prelogin', async ({ db, env, request }) => {
  const email = normEmail((await body(request)).email);
  const u = await one(db, 'SELECT * FROM users WHERE email = ?', email);
  const pack = u && currentPack(u).pack;
  if (pack?.salt) return json({ salt: pack.salt, iter: pack.iter || ITER });
  return json({ salt: await fakeSalt(env, email), iter: ITER });
});

route('POST', '/login', async ({ db, request }) => {
  const b = await body(request);
  const email = normEmail(b.email);
  const u = await one(db, 'SELECT * FROM users WHERE email = ?', email);
  if (!u) fail(401, 'wrong_password', 'E-mail ou senha incorretos.');
  if (u.locked_until > Date.now()) fail(429, 'locked', 'Muitas tentativas erradas. Aguarde 15 minutos e tente de novo.');
  const { pack, mustChange } = currentPack(u);
  if (!(await proofOk(b.proof, pack))) { await countFail(db, u); fail(401, 'wrong_password', 'E-mail ou senha incorretos.'); }
  if (STATUS_MSG[u.status]) fail(403, u.status === 'bloqueado' ? 'blocked' : 'disabled', STATUS_MSG[u.status]);
  if (b.as === 'admin' && u.role !== 'admin') fail(403, 'not_admin', 'Esta conta não tem permissão de administrador.');
  if (b.as !== 'admin' && u.role === 'admin') fail(403, 'is_admin', 'Este e-mail é do administrador. Use "Entrar como administrador".');
  await run(db, 'UPDATE users SET fails = 0, locked_until = 0, last_access = ? WHERE id = ?', nowIso(), u.id);
  const s = await newSession(db, u, !!b.keep);
  return json({ ...s, user: publicUser(u), wrapped: pack.wrapped, mustChange, ...(u.role === 'admin' ? { publicKey: u.pubkey } : {}) });
});

route('POST', '/logout', async ({ db, request }) => {
  try { const u = await auth(db, request); await run(db, 'DELETE FROM sessions WHERE token = ?', u.sessionHash); } catch {}
  return json({ ok: true });
});

route('GET', '/me', async ({ db, request }) => {
  const u = await auth(db, request);
  return json({ user: publicUser(u), ...(u.role === 'admin' ? { publicKey: u.pubkey } : {}) });
});

/** Troca de senha: exige a prova da senha em uso e recebe o novo pacote (feito no aparelho). */
route('POST', '/password', async ({ db, request }) => {
  const u = await auth(db, request);
  const b = await body(request);
  if (!(await proofOk(b.proof, currentPack(u).pack))) { await countFail(db, u); fail(403, 'wrong_password', 'A senha atual está incorreta.'); }
  if (!validPack(b.pack)) fail(400, 'invalid_argument', 'Pedido inválido.');
  const t = nowIso();
  if (u.role === 'admin') await run(db, 'UPDATE users SET own_pack = ?, updated_at = ? WHERE id = ?', JSON.stringify(b.pack), t, u.id);
  else await run(db, 'UPDATE users SET own_pack = ?, changed_for = nonce, activated_for = nonce, activated_at = ?, updated_at = ? WHERE id = ?', JSON.stringify(b.pack), t, t, u.id);
  return json({ ok: true });
});

/** Confere a senha da sessão atual (trocar senha) e devolve a chave guardada, ainda cifrada. */
route('POST', '/unlock', async ({ db, request }) => {
  const u = await auth(db, request);
  const b = await body(request);
  const { pack } = currentPack(u);
  if (!(await proofOk(b.proof, pack))) { await countFail(db, u); fail(403, 'wrong_password', 'A senha atual está incorreta.'); }
  return json({ wrapped: pack.wrapped });
});

// ---------- administrador ----------
const STATUSES = new Set(['ativo', 'desativado', 'bloqueado']);

route('GET', '/admin/users', async ({ db, request }) => {
  needAdmin(await auth(db, request));
  const rows = await all(db, "SELECT * FROM users WHERE role = 'cuidadora' ORDER BY name");
  return json({ users: rows.map((u) => ({
    id: u.id, name: u.name, email: u.email, phone: u.phone, adminStatus: u.status,
    status: u.status !== 'ativo' ? u.status : u.activated_for === u.nonce ? 'ativo' : 'pendente',
    createdAt: u.created_at, updatedAt: u.updated_at, lastAccess: u.last_access || '', escrow: u.escrow,
  })) });
});

route('POST', '/admin/users', async ({ db, request }) => {
  const admin = await auth(db, request);
  needAdmin(admin);
  const b = await body(request);
  const email = normEmail(b.email);
  if (!str(b.name)) fail(400, 'name', 'Informe o nome.');
  if (!okEmail(email)) fail(400, 'email', 'Confira o e-mail: ele parece incompleto.');
  if (!validPack(b.tempPack) || typeof b.escrow !== 'string' || b.escrow.length > 2000) fail(400, 'invalid_argument', 'Pedido inválido.');
  if (await one(db, 'SELECT id FROM users WHERE email = ?', email)) fail(409, 'dup', 'Já existe um acesso com esse e-mail.');
  const id = 'u' + randId(10).replace(/[-_]/g, 'x');
  const t = nowIso();
  await run(db, `INSERT INTO users (id, role, email, name, phone, status, nonce, temp_pack, escrow, created_at, updated_at, created_by)
    VALUES (?, 'cuidadora', ?, ?, ?, 'ativo', ?, ?, ?, ?, ?, ?)`, id, email, str(b.name), str(b.phone, 40), randId(9), JSON.stringify(b.tempPack), b.escrow, t, t, admin.email);
  return json({ id });
});

route('PATCH', '/admin/users/:id', async ({ db, request, p }) => {
  needAdmin(await auth(db, request));
  const u = await one(db, "SELECT * FROM users WHERE id = ? AND role = 'cuidadora'", p.id);
  if (!u) fail(404, 'not_found', 'Usuária não encontrada.');
  const b = await body(request);
  const next = { name: u.name, email: u.email, phone: u.phone, status: u.status };
  if (b.name !== undefined) { next.name = str(b.name); if (!next.name) fail(400, 'name', 'Informe o nome.'); }
  if (b.phone !== undefined) next.phone = str(b.phone, 40);
  if (b.email !== undefined) {
    next.email = normEmail(b.email);
    if (!okEmail(next.email)) fail(400, 'email', 'Confira o e-mail: ele parece incompleto.');
    if (next.email !== u.email && (await one(db, 'SELECT id FROM users WHERE email = ?', next.email))) fail(409, 'dup', 'Já existe um acesso com esse e-mail.');
  }
  if (b.status !== undefined) { if (!STATUSES.has(b.status)) fail(400, 'invalid_argument', 'Situação inválida.'); next.status = b.status; }
  await run(db, 'UPDATE users SET name = ?, email = ?, phone = ?, status = ?, updated_at = ?, fails = 0, locked_until = 0 WHERE id = ?', next.name, next.email, next.phone, next.status, nowIso(), u.id);
  // bloqueio/desativação: as sessões passam a ser recusadas com o aviso (auth confere a situação a cada pedido)
  if (next.email !== u.email) await run(db, 'DELETE FROM sessions WHERE uid = ?', u.id);
  return json({ ok: true });
});

/** Nova senha temporária: os dados são mantidos (a chave de dados vem da cópia do administrador). */
route('POST', '/admin/users/:id/reset', async ({ db, request, p }) => {
  needAdmin(await auth(db, request));
  const u = await one(db, "SELECT id FROM users WHERE id = ? AND role = 'cuidadora'", p.id);
  if (!u) fail(404, 'not_found', 'Usuária não encontrada.');
  const b = await body(request);
  if (!validPack(b.tempPack)) fail(400, 'invalid_argument', 'Pedido inválido.');
  await run(db, 'UPDATE users SET temp_pack = ?, nonce = ?, fails = 0, locked_until = 0, updated_at = ? WHERE id = ?', JSON.stringify(b.tempPack), randId(9), nowIso(), u.id);
  await run(db, 'DELETE FROM sessions WHERE uid = ?', u.id);
  return json({ ok: true });
});

// ---------- dados da cuidadora (sempre cifrados) ----------
const checkName = (...xs) => { for (const x of xs) if (!NAME_RE.test(x)) fail(400, 'invalid_argument', 'Pedido inválido.'); };
const outDoc = (r) => ({ col: r.col, id: r.id, seq: r.seq, deleted: !!r.deleted, ...(r.deleted ? {} : { ...parse(r.body), ...(r.date ? { date: r.date } : {}) }) });

/** Alterações desde `after` (número de sequência). Na primeira carga, logs/reports só a partir de `since`. */
route('GET', '/sync', async ({ db, request, url }) => {
  const u = await auth(db, request);
  needCarer(u);
  const after = Math.max(0, Number(url.searchParams.get('after')) || 0);
  const since = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('since') || '') ? url.searchParams.get('since') : '';
  const rows = await all(db, `SELECT * FROM docs WHERE uid = ? AND seq > ?
      AND (? = 0 OR deleted = 0) AND (? = '' OR col NOT IN ('logs', 'reports') OR deleted = 1 OR date >= ?)
    ORDER BY seq LIMIT ?`, u.id, after, after, since, since, SYNC_PAGE + 1);
  const more = rows.length > SYNC_PAGE;
  const page = rows.slice(0, SYNC_PAGE);
  return json({ docs: page.map(outDoc), cursor: page.length ? page[page.length - 1].seq : after, more });
});

route('GET', '/docs/:col', async ({ db, request, url, p }) => {
  const u = await auth(db, request);
  needCarer(u);
  checkName(p.col);
  const from = url.searchParams.get('from') || '0000-00-00', to = url.searchParams.get('to') || '9999-99-99';
  const rows = WINDOWED.has(p.col)
    ? await all(db, 'SELECT * FROM docs WHERE uid = ? AND col = ? AND deleted = 0 AND date >= ? AND date <= ? LIMIT 20000', u.id, p.col, from, to)
    : await all(db, 'SELECT * FROM docs WHERE uid = ? AND col = ? AND deleted = 0 LIMIT 20000', u.id, p.col);
  return json({ docs: rows.map(outDoc) });
});

route('GET', '/docs/:col/:id', async ({ db, request, p }) => {
  const u = await auth(db, request);
  needCarer(u);
  checkName(p.col, p.id);
  const r = await one(db, 'SELECT * FROM docs WHERE uid = ? AND col = ? AND id = ? AND deleted = 0', u.id, p.col, p.id);
  return json({ doc: r ? outDoc(r) : null });
});

route('PUT', '/docs/:col/:id', async ({ db, request, p }) => {
  const u = await auth(db, request);
  needCarer(u);
  checkName(p.col, p.id);
  const b = await body(request, MAX_DOC + 1000);
  if (!b.enc || typeof b.enc.iv !== 'string' || typeof b.enc.ct !== 'string') fail(400, 'invalid_argument', 'Os dados precisam chegar cifrados.');
  const date = typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(b.date) ? b.date.slice(0, 10) : null;
  const stored = JSON.stringify({ enc: b.enc, v: b.v || 1 });
  if (stored.length > MAX_DOC) fail(413, 'invalid_argument', 'Este registro ficou grande demais.');
  await run(db, `INSERT INTO docs (uid, col, id, date, body, deleted, seq)
      VALUES (?1, ?2, ?3, ?4, ?5, 0, (SELECT COALESCE(MAX(seq), 0) + 1 FROM docs WHERE uid = ?1))
    ON CONFLICT (uid, col, id) DO UPDATE SET date = excluded.date, body = excluded.body, deleted = 0, seq = excluded.seq`, u.id, p.col, p.id, date, stored);
  return json({ ok: true });
});

route('DELETE', '/docs/:col/:id', async ({ db, request, p }) => {
  const u = await auth(db, request);
  needCarer(u);
  checkName(p.col, p.id);
  await run(db, `UPDATE docs SET body = NULL, deleted = 1, seq = (SELECT COALESCE(MAX(seq), 0) + 1 FROM docs WHERE uid = ?1)
    WHERE uid = ?1 AND col = ?2 AND id = ?3`, u.id, p.col, p.id);
  return json({ ok: true });
});

// ---------- arquivos (já cifrados no aparelho) ----------
route('POST', '/files', async ({ db, request }) => {
  const u = await auth(db, request);
  needCarer(u);
  if (Number(request.headers.get('content-length') || 0) > MAX_FILE) fail(413, 'too_large', 'Arquivo grande demais (máximo 20 MB).');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length) fail(400, 'invalid_argument', 'Arquivo vazio.');
  if (bytes.length > MAX_FILE) fail(413, 'too_large', 'Arquivo grande demais (máximo 20 MB).');
  const id = 'f' + randId(15).replace(/[-_]/g, 'x');
  const n = Math.ceil(bytes.length / CHUNK);
  const stmts = [];
  for (let i = 0; i < n; i++) stmts.push(db.prepare('INSERT INTO chunks (fid, n, data) VALUES (?, ?, ?)').bind(id, i, bytes.subarray(i * CHUNK, (i + 1) * CHUNK)));
  stmts.push(db.prepare('INSERT INTO files (id, uid, size, chunks, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, u.id, bytes.length, n, nowIso()));
  await db.batch(stmts);
  return json({ id });
});

route('GET', '/files/:id', async ({ db, request, p }) => {
  const u = await auth(db, request);
  needCarer(u);
  const f = await one(db, 'SELECT * FROM files WHERE id = ? AND uid = ?', p.id, u.id);
  if (!f) fail(404, 'not_found', 'Arquivo não encontrado.');
  const parts = await all(db, 'SELECT data FROM chunks WHERE fid = ? ORDER BY n', f.id);
  const out = new Uint8Array(f.size);
  let o = 0;
  for (const r of parts) { const d = new Uint8Array(r.data); out.set(d, o); o += d.length; }
  return new Response(out, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, no-store' } });
});

route('DELETE', '/files/:id', async ({ db, request, p }) => {
  const u = await auth(db, request);
  needCarer(u);
  const f = await one(db, 'SELECT id FROM files WHERE id = ? AND uid = ?', p.id, u.id);
  if (f) await db.batch([db.prepare('DELETE FROM chunks WHERE fid = ?').bind(f.id), db.prepare('DELETE FROM files WHERE id = ?').bind(f.id)]);
  return json({ ok: true });
});

// ---------------- entrada ----------------
export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, '') || '/';
  try {
    if (!env.DB) fail(503, 'no_database', 'Falta ligar o banco D1 ao projeto no Cloudflare (Settings > Bindings > D1, nome DB).');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const origin = request.headers.get('origin');
      if (origin && origin !== url.origin) fail(403, 'permission_denied', 'Origem não permitida.');
    }
    await ensureSchema(env.DB);
    for (const r of routes) {
      if (r.method !== request.method) continue;
      const m = path.match(r.re);
      if (m) return await r.fn({ db: env.DB, env, request, url, p: Object.fromEntries(Object.entries(m.groups || {}).map(([k, v]) => [k, decodeURIComponent(v)])) });
    }
    fail(404, 'not_found', 'Endereço não encontrado.');
  } catch (e) {
    if (e instanceof HttpError) return json({ error: { code: e.code, message: e.message } }, e.status);
    console.error(e);
    return json({ error: { code: 'unavailable', message: 'O servidor não conseguiu concluir. Tente novamente em instantes.' } }, 500);
  }
}
