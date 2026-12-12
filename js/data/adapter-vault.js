// Cofre: cifra cada documento e arquivo antes de chegar ao banco, e decifra na leitura.
// Só quem tem a senha da cuidadora (ou o administrador, para redefinir) abre os dados.
// O campo `date` fica visível para permitir buscas por período; todo o resto é cifrado.
import { encryptJson, decryptJson, aesEncrypt, aesDecrypt } from '../auth/crypto.js';

export class EncryptedAdapter {
  constructor(base, key) {
    this.base = base;
    this.key = key;
    this.name = base.name;
    this.cache = new Map(); // col -> Map(id -> doc decifrado)
    this.urls = new Map();
  }

  init() { return this.base.init(); }

  async _open(d) {
    if (!d?.enc) return d;
    try { return { ...(await decryptJson(this.key, d.enc)), id: d.id }; }
    catch { return null; } // documento ilegível (chave diferente): ignorado
  }

  _remember(col, docs) {
    const m = this.cache.get(col) || new Map();
    for (const d of docs) if (d) m.set(d.id, d);
    this.cache.set(col, m);
  }

  subscribe(col, opts, onDocs, onError) {
    let seq = 0;
    return this.base.subscribe(col, opts, async (docs, meta) => {
      const my = ++seq;
      const plain = (await Promise.all(docs.map((d) => this._open(d)))).filter(Boolean);
      if (my !== seq) return; // chegou um snapshot mais novo
      this.cache.set(col, new Map(plain.map((d) => [d.id, d])));
      onDocs(plain, meta);
    }, onError);
  }

  async query(col, field, from, to) {
    const docs = (await Promise.all((await this.base.query(col, field, from, to)).map((d) => this._open(d)))).filter(Boolean);
    this._remember(col, docs);
    return docs;
  }

  async all(col) { return (await Promise.all((await this.base.all(col)).map((d) => this._open(d)))).filter(Boolean); }

  async getOne(col, id) {
    const c = this.cache.get(col)?.get(id);
    if (c) return c;
    const d = await this._open(await this.base.getOne(col, id));
    if (d) this._remember(col, [d]);
    return d;
  }

  async put(col, id, data) {
    const { id: _drop, ...body } = data;
    this._remember(col, [{ ...body, id }]);
    const sealed = { enc: await encryptJson(this.key, body), v: 1 };
    if (body.date) sealed.date = body.date;
    return this.base.put(col, id, sealed);
  }

  /** Mescla campos (objetos aninhados se fundem; listas são substituídas). */
  async merge(col, id, partial) {
    const cur = await this.getOne(col, id);
    if (!cur) throw Object.assign(new Error('Documento não encontrado'), { code: 'invalid_argument' });
    const deep = (t, s) => {
      const o = { ...t };
      for (const [k, v] of Object.entries(s)) o[k] = v && typeof v === 'object' && !Array.isArray(v) && t?.[k] && typeof t[k] === 'object' && !Array.isArray(t[k]) ? deep(t[k], v) : v;
      return o;
    };
    return this.put(col, id, deep(cur, partial));
  }

  remove(col, id) { this.cache.get(col)?.delete(id); return this.base.remove(col, id); }

  get canUpload() { return this.base.canUpload; }

  async upload(blob) {
    const box = await aesEncrypt(this.key, new Uint8Array(await blob.arrayBuffer()));
    const sealed = new Blob([JSON.stringify({ carelife: 1, type: blob.type || 'application/octet-stream', ...box })], { type: 'application/json' });
    return this.base.upload(sealed);
  }

  deleteFile(id) { const u = this.urls.get(id); if (u) URL.revokeObjectURL(u); this.urls.delete(id); return this.base.deleteFile(id); }

  /** Arquivo decifrado (Blob). */
  async fileBlob(id) {
    const raw = await this.base.fetchFile(id);
    const txt = await raw.text();
    let box;
    try { box = JSON.parse(txt); } catch { return raw; }
    if (!box?.carelife) return raw;
    return new Blob([await aesDecrypt(this.key, box)], { type: box.type });
  }

  async fileUrl(id) {
    if (!this.urls.has(id)) this.urls.set(id, URL.createObjectURL(await this.fileBlob(id)));
    return this.urls.get(id);
  }

  saveFile(name, data) { return this.base.saveFile(name, data); }

  close() { for (const u of this.urls.values()) URL.revokeObjectURL(u); this.urls.clear(); this.cache.clear(); this.key = null; this.base.close?.(); }
}

