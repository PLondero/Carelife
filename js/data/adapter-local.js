// Adaptador SOMENTE para desenvolvimento em localhost (testes da interface).
// Mesmo contrato do ClaudeAdapter, guardando no localStorage deste navegador.

const KEY = 'carelife-dev-db';

export class LocalDevAdapter {
  constructor(userId) {
    this.name = 'local-dev';
    this.userId = userId;
    this.subs = [];
    this.files = new Map();
  }

  async init() { return { userId: this.userId }; }

  _db() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
  _ns(col) { return `${this.userId}/${col}`; }
  _docs(col) { return Object.entries(this._db()[this._ns(col)] || {}).map(([id, d]) => ({ ...d, id })); }
  _write(fn) {
    const db = this._db(); fn(db);
    localStorage.setItem(KEY, JSON.stringify(db));
    setTimeout(() => this.subs.forEach((s) => this._emit(s)), 0);
  }
  _emit(s) {
    let docs = this._docs(s.col);
    if (s.opts?.since) docs = docs.filter((d) => (d[s.opts.field || 'date'] || '') >= s.opts.since);
    s.onDocs(docs, { fromCache: false, hasPendingWrites: false });
  }

  subscribe(col, opts, onDocs) {
    const s = { col, opts, onDocs };
    this.subs.push(s);
    setTimeout(() => this._emit(s), 30);
    return () => { this.subs = this.subs.filter((x) => x !== s); };
  }

  async query(col, field, from, to) { return this._docs(col).filter((d) => (!from || d[field] >= from) && (!to || d[field] <= to)); }
  async all(col) { return this._docs(col); }
  async getOne(col, id) { const d = this._db()[this._ns(col)]?.[id]; return d ? { ...d, id } : null; }

  async put(col, id, data) {
    const { id: _d, ...body } = data;
    this._write((db) => { (db[this._ns(col)] ||= {})[id] = JSON.parse(JSON.stringify(body)); });
  }
  async remove(col, id) { this._write((db) => { if (db[this._ns(col)]) delete db[this._ns(col)][id]; }); }

  get canUpload() { return true; }
  async upload(blob) { const id = 'dev-' + Math.random().toString(36).slice(2); this.files.set(id, blob); return { id }; }
  async deleteFile(id) { this.files.delete(id); }
  async fetchFile(id) { const b = this.files.get(id); if (!b) throw new Error('Arquivo não encontrado.'); return b; }

  async saveFile(filename, data) {
    // Em desenvolvimento não baixa nada: só registra (evita downloads durante testes).
    const size = data instanceof Blob ? data.size : String(data).length;
    console.info('[dev] arquivo gerado', filename, size);
    window.__lastSaved = { filename, size };
    return { status: 'saved' };
  }
}
