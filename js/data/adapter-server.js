// Adaptador de persistência para a API própria (Cloudflare Pages Functions + D1).
// O conteúdo chega aqui já cifrado pelo EncryptedAdapter (adapter-vault.js); o servidor
// separa os dados de cada cuidadora pela sessão, sem ver o conteúdo.
//
// Contrato de adaptador:
//   init() -> { userId }
//   subscribe(col, opts, onDocs, onError) -> unsubscribe
//   query(col, field, from, to) -> Promise<doc[]>
//   all(col) / getOne(col, id) / put(col, id, data) / remove(col, id)
//   upload(blob) -> { id }   deleteFile(id)   fetchFile(id) -> Blob   saveFile(name, data)
//
// "Tempo real": uma sincronização incremental (/api/sync?after=N) busca só o que mudou,
// a cada POLL_MS com a tela aberta, ao voltar para a aba e logo depois de cada gravação.

import { api } from './api.js';

const POLL_MS = 20000;
const strip = ({ col: _c, seq: _s, deleted: _d, ...doc }) => doc;

export class ServerAdapter {
  constructor(userId) {
    this.name = 'server';
    this.userId = userId;
    this.maps = new Map(); // col -> Map(id -> doc cifrado)
    this.subs = new Map(); // col -> Set({ opts, onDocs, onError })
    this.cursor = 0;
    this.since = '';
    this.first = true;
    this.running = null;
    this.again = false;
    this.timer = 0;
    this.closed = false;
    this.queues = new Map();
  }

  async init() {
    this._wake = () => { if (document.visibilityState === 'visible') this.sync(); };
    document.addEventListener('visibilitychange', this._wake);
    addEventListener('online', this._wake);
    return { userId: this.userId };
  }

  _map(col) { if (!this.maps.has(col)) this.maps.set(col, new Map()); return this.maps.get(col); }

  subscribe(col, opts, onDocs, onError) {
    const s = { opts, onDocs, onError };
    if (!this.subs.has(col)) this.subs.set(col, new Set());
    this.subs.get(col).add(s);
    if (opts?.since && (!this.since || opts.since < this.since)) this.since = opts.since;
    if (!this.first) setTimeout(() => this._emit(col), 0);
    else this._soon(0);
    return () => this.subs.get(col)?.delete(s);
  }

  _emit(col) {
    const docs = [...this._map(col).values()];
    for (const s of this.subs.get(col) || []) {
      const since = s.opts?.since, field = s.opts?.field || 'date';
      s.onDocs(since ? docs.filter((d) => (d[field] || '') >= since) : docs, { fromCache: false, hasPendingWrites: false });
    }
  }

  _soon(ms) {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), ms);
  }

  /** Busca as alterações desde a última sincronização e avisa as telas. */
  async sync() {
    if (this.closed) return;
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      const changed = new Set();
      try {
        let more = true;
        while (more && !this.closed) {
          const q = new URLSearchParams({ after: String(this.cursor) });
          if (this.since) q.set('since', this.since);
          const r = await api.get('/sync?' + q);
          for (const d of r.docs) {
            const m = this._map(d.col);
            if (d.deleted) m.delete(d.id); else m.set(d.id, strip(d));
            changed.add(d.col);
          }
          this.cursor = r.cursor;
          more = r.more;
        }
        if (this.first) { this.first = false; for (const col of this.subs.keys()) changed.add(col); }
        for (const col of changed) this._emit(col);
      } catch (e) {
        if (this.first) for (const set of this.subs.values()) for (const s of set) s.onError?.(e);
        else console.warn('sincronização', e);
      } finally {
        this.running = null;
        if (this.again) { this.again = false; this._soon(0); }
        else if (!this.closed && !this.first) this._soon(document.visibilityState === 'visible' ? POLL_MS : POLL_MS * 6);
      }
    })();
    return this.running;
  }

  async query(col, field, from, to) {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    return (await api.get(`/docs/${encodeURIComponent(col)}?${q}`)).docs.map(strip);
  }

  async all(col) { return (await api.get(`/docs/${encodeURIComponent(col)}`)).docs.map(strip); }

  async getOne(col, id) {
    const local = this.maps.get(col)?.get(id);
    if (local) return local;
    const r = await api.get(`/docs/${encodeURIComponent(col)}/${encodeURIComponent(id)}`);
    return r.doc ? strip(r.doc) : null;
  }

  /** Uma gravação por vez, por documento, com uma nova tentativa se a rede falhar. */
  _enqueue(key, fn) {
    const prev = this.queues.get(key) || Promise.resolve();
    const run = async () => {
      try { return await fn(); } catch (e) {
        if (e?.code !== 'unavailable') throw e;
        await new Promise((r) => setTimeout(r, 600 + Math.random() * 900));
        return fn();
      }
    };
    const next = prev.catch(() => {}).then(run);
    this.queues.set(key, next);
    next.finally(() => { if (this.queues.get(key) === next) this.queues.delete(key); this._soon(400); }).catch(() => {});
    return next;
  }

  put(col, id, data) {
    const { id: _drop, ...body } = data;
    this._map(col).set(id, { ...body, id });
    return this._enqueue(`${col}/${id}`, () => api.put(`/docs/${encodeURIComponent(col)}/${encodeURIComponent(id)}`, body));
  }

  remove(col, id) {
    this._map(col).delete(id);
    return this._enqueue(`${col}/${id}`, () => api.del(`/docs/${encodeURIComponent(col)}/${encodeURIComponent(id)}`));
  }

  get canUpload() { return true; }

  async upload(blob) {
    if (blob.size > 20 * 1024 * 1024) throw new Error('Arquivo grande demais (máximo 20 MB).');
    const r = await api.call('POST', '/files', undefined, { binary: blob });
    return { id: r.id };
  }

  async deleteFile(id) { await api.del('/files/' + encodeURIComponent(id)); }

  fetchFile(id) { return api.get('/files/' + encodeURIComponent(id), { raw: true }); }

  /** Baixa um arquivo gerado no aparelho (PDF, backup). */
  async saveFile(filename, data) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: /\.json$/i.test(filename) ? 'application/json' : 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return { status: 'saved' };
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this._wake);
    removeEventListener('online', this._wake);
  }
}
