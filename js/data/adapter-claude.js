// Adaptador de persistência para o Claude Pages (capabilities `db`, `assets`, `downloads`).
// Grava em data/users/<conta>/cl-<cuidadora>/<coleção>/<doc>. O conteúdo chega aqui já cifrado
// pelo EncryptedAdapter (adapter-vault.js).
//
// Contrato de adaptador (o mesmo que um futuro adaptador REST/VPS deve cumprir):
//   init() -> { userId }
//   subscribe(col, opts, onDocs, onError) -> unsubscribe
//   query(col, field, from, to) -> Promise<doc[]>
//   getOne(col, id) / put(col, id, data) / merge(col, id, partial) / remove(col, id)
//   upload(blob) -> { id }   deleteFile(id)   fetchFile(id) -> Blob   saveFile(name, data)

import { addDays, daysBetween } from '../core/util.js';

export class ClaudeAdapter {
  /** root: documento-base no espaço privado, ex. data/users/<conta>/cl-<cuidadora>. */
  constructor(root, userId) {
    this.name = 'claude';
    this.root = root;
    this.userId = userId;
    this.queues = new Map(); // uma escrita por vez, por documento
  }

  async init() {
    const c = window.claude;
    const db = await c.use('db');
    if (!db) throw Object.assign(new Error('Sessão não autenticada'), { code: 'signed_out' });
    this.db = db;
    try { this.assets = await c.use('assets'); } catch {}
    try { this.downloads = await c.use('downloads'); } catch {}
    return { userId: this.userId };
  }

  col(name) { return this.db.collection(`${this.root}/${name}`); }

  subscribe(col, opts, onDocs, onError) {
    let q = this.col(col);
    if (opts?.since) q = q.where(opts.field || 'date', '>=', opts.since);
    return q.onSnapshot(
      (snap) => onDocs(snap.docs.map((d) => ({ ...d.data(), id: d.id })), snap.metadata),
      (e) => onError?.(e),
    );
  }

  /** Consulta por intervalo de datas; divide o intervalo quando passa de 1000 documentos. */
  async query(col, field, from, to) {
    from = from || '2000-01-01';
    to = to || '2100-12-31';
    const snap = await this.col(col).where(field, '>=', from).where(field, '<=', to).limit(1000).get();
    const docs = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    if (docs.length < 1000 || from === to) return docs;
    const m = addDays(from, Math.floor(daysBetween(from, to) / 2));
    const [x, y] = await Promise.all([this.query(col, field, from, m), this.query(col, field, addDays(m, 1), to)]);
    return [...x, ...y];
  }

  /** Todos os documentos de uma coleção (para coleções sem data). */
  async all(col) {
    const snap = await this.col(col).limit(1000).get();
    return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  }

  async getOne(col, id) {
    const s = await this.col(col).doc(id).get();
    return s.exists ? { ...s.data(), id } : null;
  }

  _enqueue(key, fn) {
    const prev = this.queues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(() => this._retry(fn));
    this.queues.set(key, next);
    next.finally(() => { if (this.queues.get(key) === next) this.queues.delete(key); });
    return next;
  }

  async _retry(fn) {
    try { return await fn(); } catch (e) {
      if (e?.code === 'unavailable') {
        await new Promise((r) => setTimeout(r, 400 + Math.random() * 800));
        return fn();
      }
      throw e;
    }
  }

  put(col, id, data) {
    const { id: _drop, ...body } = data;
    return this._enqueue(`${col}/${id}`, () => this.col(col).doc(id).set(body));
  }

  remove(col, id) {
    return this._enqueue(`${col}/${id}`, () => this.col(col).doc(id).delete());
  }

  get canUpload() { return !!this.assets; }

  async upload(blob) {
    if (!this.assets) throw new Error('Envio de arquivos indisponível nesta visualização.');
    const r = await this.assets.upload(blob);
    return { id: r.id };
  }

  async deleteFile(id) { if (this.assets) await this.assets.delete(id); }

  async fetchFile(id) {
    const r = await fetch('/_blob/' + encodeURIComponent(id));
    if (!r.ok) throw new Error('Arquivo não encontrado.');
    return r.blob();
  }

  async saveFile(filename, data) {
    if (!this.downloads) throw new Error('Downloads indisponíveis nesta visualização.');
    return this.downloads.save({ filename, data });
  }
}
