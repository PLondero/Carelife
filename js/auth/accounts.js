// Contas do CareLife: administrador (Londero Company) e cuidadoras.
//
// Regras do banco (aplicadas pelo SERVIDOR, declaradas na publicação):
//   app/registry          leitura: administrador · escrita: só a conta dona do CareLife.
//                         Cadastro completo das cuidadoras, chaves do admin, cópias de segurança.
//   logins/<hash e-mail>  leitura: quem tem acesso · escrita: só a dona. Só é encontrado por quem
//                         já sabe o e-mail. Status, nome e o pacote da senha temporária.
//   access/<conta Claude> cada pessoa grava só a sua; o administrador lê: último acesso, ativação.
//   data/users/<conta Claude>/cl-<id>   espaço PRIVADO da cuidadora (nem a dona lê):
//                         sua senha definitiva e todos os dados, cifrados com a chave dela.
import { passwordPack, openPack, newAdminKeys, openAdminPrivate, escrowFor, openEscrow, newDataKeyRaw, tempPassword, rand, b64, sha256 } from './crypto.js';

export const STATUS_LABEL = { ativo: 'Ativo', pendente: 'Pendente de ativação', desativado: 'Desativado', bloqueado: 'Bloqueado' };
export const MIN_PASS = 8;
export const normEmail = (e) => String(e || '').trim().toLowerCase();
const emailKey = async (e) => (await sha256('carelife:' + normEmail(e))).replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
const newId = () => 'u' + Array.from(rand(10), (x) => (x % 36).toString(36)).join('');
const now = () => new Date().toISOString();

export class AuthError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Plataforma de baixo nível no Claude Pages. */
export class ClaudePlatform {
  async init() {
    const c = window.claude;
    if (!c?.use) throw new AuthError('no_platform', 'Plataforma indisponível');
    const [db, user] = await Promise.all([c.use('db'), c.use('user')]);
    if (!db || !user) throw new AuthError('signed_out', 'Sem sessão');
    this.db = db;
    this.uid = await user.id();
    try { this.owner = !!(await user.isOwner()); } catch { this.owner = false; }
    return this;
  }
  async get(path) {
    try { const s = await this.db.doc(path).get(); return s.exists ? s.data() : null; }
    catch (e) { if (e?.code === 'permission_denied') return null; throw e; }
  }
  set(path, data) { return this.db.doc(path).set(JSON.parse(JSON.stringify(data))); }
  async list(col) {
    try { const s = await this.db.collection(col).limit(1000).get(); return s.docs.map((d) => ({ id: d.id, ...d.data() })); }
    catch (e) { if (e?.code === 'permission_denied') return []; throw e; }
  }
}

/** Plataforma local (apenas desenvolvimento em localhost). */
export class LocalPlatform {
  async init() { this.owner = true; this.uid = 'dev-user'; return this; }
  _all() { try { return JSON.parse(localStorage.getItem('carelife-dev-docs') || '{}'); } catch { return {}; } }
  async get(path) { return this._all()[path] || null; }
  async set(path, data) { const a = this._all(); a[path] = JSON.parse(JSON.stringify(data)); localStorage.setItem('carelife-dev-docs', JSON.stringify(a)); }
  async list(col) { return Object.entries(this._all()).filter(([k]) => k.startsWith(col + '/') && k.split('/').length === col.split('/').length + 1).map(([k, v]) => ({ id: k.split('/').pop(), ...v })); }
}

export class Accounts {
  constructor(platform) { this.p = platform; this.reg = null; }

  get isOwner() { return !!this.p.owner; }
  ownPath(acc) { return `data/users/${this.p.uid}/cl-${acc}`; }
  vaultRoot(acc) { return this.ownPath(acc); }

  async hasAdmin() { return !!(await this.p.get('logins/_admin')); }

  // ---------------- administrador ----------------
  async setupAdmin({ name, email, password }) {
    if (!this.isOwner) throw new AuthError('not_owner', 'Somente a conta dona do CareLife pode criar o administrador.');
    if (await this.hasAdmin()) throw new AuthError('exists', 'O administrador já foi configurado.');
    if (password.length < 10) throw new AuthError('weak', 'A senha do administrador precisa ter pelo menos 10 caracteres.');
    const keys = await newAdminKeys(password);
    this.reg = { v: 1, admin: { name, email: normEmail(email), keys, createdAt: now() }, users: {} };
    await this.p.set('app/registry', this.reg);
    await this.p.set('logins/_admin', { email: normEmail(email), at: now() });
  }

  async adminLogin(email, password) {
    if (!this.isOwner) throw new AuthError('not_owner', 'Esta conta não tem permissão de administrador.');
    const reg = await this.p.get('app/registry');
    if (!reg?.admin) throw new AuthError('no_admin', 'O administrador ainda não foi configurado.');
    if (normEmail(email) !== reg.admin.email) throw new AuthError('not_found', 'Não encontramos um administrador com esse e-mail.');
    const priv = await openAdminPrivate(password, reg.admin.keys.pack);
    if (!priv) throw new AuthError('wrong_password', 'A senha está incorreta. Tente novamente.');
    this.reg = reg;
    return { role: 'admin', name: reg.admin.name, email: reg.admin.email, privateKey: priv };
  }

  async loadRegistry() { this.reg = await this.p.get('app/registry'); return this.reg; }

  /** Lista para o painel, com situação calculada e último acesso. */
  async listUsers() {
    await this.loadRegistry();
    const acc = {};
    for (const d of await this.p.list('access')) for (const [id, v] of Object.entries(d.accs || {})) {
      if (!acc[id] || (v.lastAccess || '') > (acc[id].lastAccess || '')) acc[id] = v;
    }
    return Object.entries(this.reg?.users || {}).map(([id, u]) => {
      const a = acc[id] || {};
      const activated = a.activatedFor === u.resetNonce;
      const status = u.status === 'bloqueado' || u.status === 'desativado' ? u.status : activated ? 'ativo' : 'pendente';
      return { id, ...u, status, adminStatus: u.status, lastAccess: a.lastAccess || '' };
    }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async _saveUser(id, u) {
    this.reg = { ...this.reg, users: { ...this.reg.users, [id]: u } };
    await this.p.set('app/registry', this.reg);
    await this.p.set(`logins/${u.emailKey}`, { acc: id, name: u.name, status: u.status, nonce: u.resetNonce, pack: u.tempPack || null });
  }

  async createUser(admin, { name, email, phone }) {
    await this.loadRegistry();
    const em = normEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new AuthError('email', 'Confira o e-mail: ele parece incompleto.');
    if (Object.values(this.reg.users).some((u) => u.email === em) || this.reg.admin.email === em) throw new AuthError('dup', 'Já existe um acesso com esse e-mail.');
    const id = newId();
    const temp = tempPassword();
    const dataKey = newDataKeyRaw();
    const u = {
      name: String(name).trim(), email: em, emailKey: await emailKey(em), phone: phone || '', status: 'ativo', role: 'cuidadora',
      createdAt: now(), updatedAt: now(), createdBy: admin.email,
      resetNonce: b64(rand(9)), tempPack: await passwordPack(temp, dataKey),
      escrow: await escrowFor(this.reg.admin.keys.publicKey, dataKey),
    };
    await this._saveUser(id, u);
    return { id, temp };
  }

  async updateUser(id, fields) {
    await this.loadRegistry();
    const u = this.reg.users[id];
    if (!u) throw new AuthError('not_found', 'Usuária não encontrada.');
    const next = { ...u, ...fields, updatedAt: now() };
    if (fields.email && normEmail(fields.email) !== u.email) {
      next.email = normEmail(fields.email);
      if (Object.entries(this.reg.users).some(([k, x]) => k !== id && x.email === next.email)) throw new AuthError('dup', 'Já existe um acesso com esse e-mail.');
      next.emailKey = await emailKey(next.email);
      await this.p.set(`logins/${u.emailKey}`, { moved: true, status: 'desativado' }); // e-mail antigo deixa de entrar
    }
    await this._saveUser(id, next);
  }

  /** Nova senha temporária. O administrador nunca vê a senha da cuidadora; os dados dela são mantidos. */
  async resetPassword(admin, id) {
    await this.loadRegistry();
    const u = this.reg.users[id];
    const dataKey = await openEscrow(admin.privateKey, u.escrow);
    const temp = tempPassword();
    await this._saveUser(id, { ...u, resetNonce: b64(rand(9)), tempPack: await passwordPack(temp, dataKey), updatedAt: now() });
    return temp;
  }

  // ---------------- cuidadora ----------------
  async login(email, password) {
    const em = normEmail(email);
    const adm = await this.p.get('logins/_admin');
    const l = await this.p.get(`logins/${await emailKey(em)}`);
    if (!l || l.moved) {
      if (adm?.email === em) throw new AuthError('is_admin', 'Este e-mail é do administrador. Use "Entrar como administrador".');
      throw new AuthError('not_found', 'Não encontramos uma conta com esse e-mail.');
    }
    if (l.status === 'bloqueado') throw new AuthError('blocked', 'Seu acesso está bloqueado. Fale com a Londero Company.');
    if (l.status === 'desativado') throw new AuthError('disabled', 'Seu acesso está desativado. Fale com a Londero Company.');
    const own = await this.p.get(this.ownPath(l.acc));
    const usingOwn = own?.pack && own.changedFor === l.nonce;
    const key = await openPack(password, usingOwn ? own.pack : l.pack);
    if (!key) throw new AuthError('wrong_password', 'A senha está incorreta. Tente novamente.');
    const session = { role: 'cuidadora', id: l.acc, name: l.name, email: em, dataKey: key, mustChange: !usingOwn, nonce: l.nonce };
    await this._touch(session, false);
    return session;
  }

  async _touch(session, activated) {
    const path = `access/${this.p.uid}`;
    let cur = null;
    try { cur = await this.p.get(path); } catch {}
    const prev = cur?.accs?.[session.id] || {};
    const accs = { ...(cur?.accs || {}), [session.id]: { ...prev, lastAccess: now(), ...(activated ? { activatedFor: session.nonce, activatedAt: now() } : {}) } };
    try { await this.p.set(path, { accs }); } catch (e) { console.warn('registro de acesso', e); }
  }

  async changePassword(session, newPassword) {
    if (newPassword.length < MIN_PASS) throw new AuthError('weak', `A senha precisa ter pelo menos ${MIN_PASS} caracteres.`);
    const own = (await this.p.get(this.ownPath(session.id))) || {};
    await this.p.set(this.ownPath(session.id), { ...own, pack: await passwordPack(newPassword, session.dataKey), changedFor: session.nonce, changedAt: now() });
    session.mustChange = false;
    await this._touch(session, true);
  }

  /** Sessão lembrada continua válida? (não bloqueada, sem nova senha liberada pelo admin) */
  async checkSession(session) {
    const l = await this.p.get(`logins/${await emailKey(session.email)}`);
    if (!l || l.moved || l.acc !== session.id) return 'Sua sessão terminou. Entre novamente.';
    if (l.status === 'bloqueado') return 'Seu acesso está bloqueado. Fale com a Londero Company.';
    if (l.status === 'desativado') return 'Seu acesso está desativado. Fale com a Londero Company.';
    if (l.nonce !== session.nonce) return 'Sua senha foi redefinida. Entre com a senha nova.';
    const own = await this.p.get(this.ownPath(session.id));
    if (own?.changedFor !== l.nonce) return 'Entre novamente para concluir o primeiro acesso.';
    session.name = l.name || session.name;
    await this._touch(session, false);
    return '';
  }

  /** Confere a senha atual (desbloquear a tela, trocar senha). */
  async verify(session, password) {
    const own = await this.p.get(this.ownPath(session.id));
    if (!own?.pack) return false;
    return !!(await openPack(password, own.pack));
  }
}
