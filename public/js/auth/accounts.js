// Contas do CareLife: administrador (Londero Company) e cuidadoras, na API própria (/api).
//
// Quem decide o acesso é o SERVIDOR (functions/api): situação da conta, sessões, bloqueio por
// tentativas e separação dos dados de cada cuidadora. A criptografia acontece aqui, no aparelho:
//  - a senha gera uma prova (enviada) e uma chave (que nunca sai do aparelho);
//  - a chave de dados da cuidadora fica guardada cifrada pela senha dela, e uma cópia cifrada
//    com a chave pública do administrador (para redefinir a senha sem perder os dados);
//  - a chave privada do administrador fica guardada cifrada pela senha dele.
import { api } from '../data/api.js';
import { derive, unwrap, passwordPack, newAdminKeys, escrowFor, openEscrow, newDataKeyRaw, tempPassword } from './crypto.js';

export const STATUS_LABEL = { ativo: 'Ativo', pendente: 'Pendente de ativação', desativado: 'Desativado', bloqueado: 'Bloqueado' };
export const MIN_PASS = 8;
export const normEmail = (e) => String(e || '').trim().toLowerCase();
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };

export class AuthError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export class Accounts {
  constructor() { this.status = null; }

  async loadStatus() { this.status = await api.get('/status'); return this.status; }
  async hasAdmin() { return !!(this.status || (await this.loadStatus())).configured; }
  get contact() { return this.status?.contact || ''; }

  /** Prova da senha para o pacote em uso desta conta (pede o sal ao servidor). */
  async _prove(email, password) {
    const { salt, iter } = await api.post('/prelogin', { email: normEmail(email) });
    return derive(password, salt, iter);
  }

  async _login(email, password, as, keep) {
    api.setToken('');
    const d = await this._prove(email, password);
    const r = await api.post('/login', { email: normEmail(email), proof: d.proof, as, keep: !!keep });
    let key;
    try { key = await unwrap(d.kek, r.wrapped); } catch { throw new AuthError('wrong_password', 'E-mail ou senha incorretos.'); }
    api.setToken(r.token);
    return { r, key, proof: d.proof };
  }

  // ---------------- administrador ----------------
  async setupAdmin({ code, name, email, contact, password }) {
    if (password.length < 10) throw new AuthError('weak', 'A senha do administrador precisa ter pelo menos 10 caracteres.');
    const keys = await newAdminKeys(password);
    await api.post('/setup', { code, name, email: normEmail(email), contact, pack: keys.pack, publicKey: keys.publicKey });
    this.status = null;
  }

  async adminLogin(email, password) {
    const { r, key } = await this._login(email, password, 'admin', false);
    const privateKey = await crypto.subtle.importKey('pkcs8', key, RSA, false, ['decrypt']);
    this.publicKey = r.publicKey;
    return { role: 'admin', name: r.user.name, email: r.user.email, privateKey, token: r.token };
  }

  /** Lista para o painel, com situação calculada pelo servidor e último acesso. */
  async listUsers() {
    const { users } = await api.get('/admin/users');
    this.users = new Map(users.map((u) => [u.id, u]));
    return users.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async createUser(admin, { name, email, phone }) {
    const em = normEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new AuthError('email', 'Confira o e-mail: ele parece incompleto.');
    const temp = tempPassword();
    const dataKey = newDataKeyRaw();
    const r = await api.post('/admin/users', {
      name: String(name).trim(), email: em, phone: phone || '',
      tempPack: await passwordPack(temp, dataKey),
      escrow: await escrowFor(this.publicKey, dataKey),
    });
    return { id: r.id, temp };
  }

  async updateUser(id, fields) { await api.patch('/admin/users/' + encodeURIComponent(id), fields); }

  /** Nova senha temporária. O administrador nunca vê a senha da cuidadora; os dados dela são mantidos. */
  async resetPassword(admin, id) {
    const u = this.users?.get(id) || (await this.listUsers(), this.users.get(id));
    if (!u) throw new AuthError('not_found', 'Usuária não encontrada.');
    const dataKey = await openEscrow(admin.privateKey, u.escrow);
    const temp = tempPassword();
    await api.post(`/admin/users/${encodeURIComponent(id)}/reset`, { tempPack: await passwordPack(temp, dataKey) });
    return temp;
  }

  // ---------------- cuidadora ----------------
  async login(email, password, keep = false) {
    const { r, key, proof } = await this._login(email, password, 'cuidadora', keep);
    return {
      role: 'cuidadora', id: r.user.id, name: r.user.name, email: r.user.email, dataKey: key, mustChange: r.mustChange,
      nonce: r.user.nonce, token: r.token, expires: r.expires, keep: !!keep,
      proof: r.mustChange ? proof : undefined, // prova da senha temporária, usada só para criar a senha definitiva
    };
  }

  /** Troca a senha: prova a senha em uso e envia o novo pacote (a chave de dados continua a mesma). */
  async changePassword(session, newPassword, currentPassword) {
    if (newPassword.length < MIN_PASS) throw new AuthError('weak', `A senha precisa ter pelo menos ${MIN_PASS} caracteres.`);
    const proof = currentPassword ? (await this._prove(session.email, currentPassword)).proof : session.proof;
    if (!proof) throw new AuthError('wrong_password', 'Informe a senha atual.');
    await api.post('/password', { proof, pack: await passwordPack(newPassword, session.dataKey) });
    session.mustChange = false;
    session.proof = undefined;
  }

  /** Sessão lembrada continua válida? Devolve '' se sim, ou a mensagem para a tela de login. */
  async checkSession(session) {
    api.setToken(session.token);
    try {
      const { user } = await api.get('/me');
      if (user.id !== session.id || user.role !== 'cuidadora') return 'Sua sessão terminou. Entre novamente.';
      if (user.mustChange) return 'Entre novamente para concluir o primeiro acesso.';
      session.name = user.name || session.name;
      return '';
    } catch (e) {
      if (e.status === 401) { api.setToken(''); return e.message; }
      throw e;
    }
  }

  /** Confere a senha atual e devolve a chave de dados (bytes), ou null se a senha estiver errada. */
  async unlock(session, password) {
    const d = await this._prove(session.email, password);
    try {
      const r = await api.post('/unlock', { proof: d.proof });
      return await unwrap(d.kek, r.wrapped);
    } catch (e) {
      if (e.code === 'wrong_password') return null;
      throw e;
    }
  }

  logout() {
    const t = api.token;
    api.setToken('');
    if (t) fetch('/api/logout', { method: 'POST', headers: { authorization: 'Bearer ' + t } }).catch(() => {});
  }
}
