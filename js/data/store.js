// Camada de dados (repositório). A interface só conversa com esta classe;
// a infraestrutura (Claude Pages hoje, VPS amanhã) fica atrás do adaptador.

import { uid, ymd, addDays } from '../core/util.js';

/** Coleções e como são sincronizadas. `window` limita o que fica em memória. */
export const COLLECTIONS = {
  patients: {},
  doctors: {},
  contacts: {},
  care: {},
  routines: {},
  meds: {},
  appts: {},
  attachments: {},
  reports: { window: 120, field: 'date' },
  logs: { window: 120, field: 'date' }, // 1 doc por paciente/dia: administrações, atividades e sinais vitais
  audit: {}, // 1 doc por mês com a lista de alterações
  settings: {},
  // financeiro
  billing: {}, // 1 doc por paciente (id = patientId): condições combinadas
  charges: {}, // cobranças (contas a receber)
  payments: {}, // recebimentos
  expenses: {}, // despesas da cuidadora
};

export const FIN_COLS = ['billing', 'charges', 'payments', 'expenses'];

const HISTORY_KEEP = 30;
const AUDIT_KEEP = 1500;

export class Store {
  constructor(adapter) {
    this.a = adapter;
    this.c = {};
    this.loaded = new Set();
    this.listeners = new Set();
    this.unsubs = [];
    this.stale = false;
    this.errors = [];
    for (const k of Object.keys(COLLECTIONS)) this.c[k] = new Map();
  }

  async init() {
    const { userId } = await this.a.init();
    this.userId = userId;
    const since = addDays(ymd(), -1 * 120);
    this.windowStart = since;
    let resolveReady;
    this.ready = new Promise((r) => (resolveReady = r));
    const timer = setTimeout(() => { this.stale = true; this._emit(); resolveReady(); }, 10000);

    for (const [col, cfg] of Object.entries(COLLECTIONS)) {
      const opts = cfg.window ? { since, field: cfg.field } : null;
      this.unsubs.push(
        this.a.subscribe(col, opts, (docs, meta) => {
          this.c[col] = new Map(docs.map((d) => [d.id, d]));
          if (!meta?.fromCache) this.loaded.add(col);
          if (this.loaded.size === Object.keys(COLLECTIONS).length) {
            clearTimeout(timer);
            this.stale = false;
            resolveReady();
          }
          this._emit();
        }, (e) => {
          this.errors.push(e);
          clearTimeout(timer);
          resolveReady();
          this._emit();
        }),
      );
    }
    return this.ready;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const fn of this.listeners) fn(); }

  // ---------- leitura ----------
  all(col) { return [...this.c[col].values()]; }
  get(col, id) { return this.c[col].get(id) || null; }
  byPatient(col, pid) { return this.all(col).filter((d) => d.patientId === pid); }
  activePatients() { return this.all('patients').filter((p) => !p.archived).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')); }
  prefs() {
    return { name: this.userName || '', role: 'Cuidadora', lateAfter: 30, remindBefore: 10, sound: true, reportHour: '19:00', ...(this.get('settings', 'prefs') || {}) };
  }
  logId(pid, date) { return `${pid}_${date}`; }
  log(pid, date) { return this.get('logs', this.logId(pid, date)); }

  // ---------- escrita genérica ----------
  async save(col, obj, label) {
    const now = new Date().toISOString();
    const isNew = !obj.id || !this.c[col].has(obj.id);
    const doc = JSON.parse(JSON.stringify({ ...obj, id: obj.id || uid(), updatedAt: now, createdAt: obj.createdAt || now }));
    this.c[col].set(doc.id, doc); // otimista; o snapshot confirma
    this._emit();
    await this.a.put(col, doc.id, doc);
    if (label !== false) await this.audit(isNew ? 'criou' : 'editou', col, doc.id, doc.patientId || (col === 'patients' ? doc.id : ''), label || doc.name || doc.title || '');
    return doc;
  }

  async remove(col, id, label) {
    const prev = this.get(col, id);
    this.c[col].delete(id);
    this._emit();
    await this.a.remove(col, id);
    if (label !== false) await this.audit('excluiu', col, id, prev?.patientId || '', label || prev?.name || prev?.title || '');
  }

  async savePrefs(p) {
    const doc = { ...this.prefs(), ...p, id: 'prefs' };
    this.c.settings.set('prefs', doc);
    this._emit();
    await this.a.put('settings', 'prefs', doc);
  }

  // ---------- registros do dia (administração de medicamentos e atividades) ----------
  async _ensureLog(pid, date) {
    const id = this.logId(pid, date);
    let doc = this.get('logs', id);
    if (!doc) {
      doc = { id, patientId: pid, date, items: {}, vitals: [] };
      this.c.logs.set(id, doc);
      await this.a.put('logs', id, doc);
    }
    return doc;
  }

  async setOccurrence(pid, date, key, entry) {
    const doc = await this._ensureLog(pid, date);
    const p = this.prefs();
    const full = JSON.parse(JSON.stringify({ ...entry, at: entry.at || new Date().toISOString(), recordedAt: new Date().toISOString(), by: this.userId, byName: p.name || '' }));
    const next = { ...doc, items: { ...(doc.items || {}), [key]: full } };
    this.c.logs.set(doc.id, next);
    this._emit();
    await this.a.merge('logs', doc.id, { items: { [key]: full } });
    return full;
  }

  async clearOccurrence(pid, date, key) {
    const doc = this.log(pid, date);
    if (!doc?.items?.[key]) return;
    const items = { ...doc.items };
    delete items[key];
    const next = { ...doc, items };
    this.c.logs.set(doc.id, next);
    this._emit();
    await this.a.put('logs', doc.id, next);
  }

  async addVital(pid, vital) {
    const date = vital.localDate || ymd(new Date(vital.at));
    const doc = await this._ensureLog(pid, date);
    const v = { ...vital, id: uid(), by: this.userId, byName: this.prefs().name || '' };
    const vitals = [...(this.log(pid, date)?.vitals || doc.vitals || []), v];
    this.c.logs.set(doc.id, { ...this.log(pid, date), vitals });
    this._emit();
    await this.a.merge('logs', doc.id, { vitals });
    await this.audit('registrou', 'vitals', v.id, pid, `${vital.type}`);
    return v;
  }

  async removeVital(pid, date, vid) {
    const doc = this.log(pid, date);
    if (!doc) return;
    const vitals = (doc.vitals || []).filter((v) => v.id !== vid);
    this.c.logs.set(doc.id, { ...doc, vitals });
    this._emit();
    await this.a.merge('logs', doc.id, { vitals });
    await this.audit('excluiu', 'vitals', vid, pid, 'sinal vital');
  }

  // ---------- relatórios com histórico de alterações ----------
  /** `session`: identificador da edição em andamento. Salvamentos automáticos da mesma
   *  edição atualizam a versão atual em vez de criar uma nova versão a cada pausa. */
  async saveReport(r, { session } = {}) {
    const id = r.id || this.logId(r.patientId, r.date);
    const prev = this.get('reports', id);
    const now = new Date().toISOString();
    const history = [...(prev?.history || [])];
    if (prev && session && prev.session === session) {
      const doc = { ...prev, ...r, id, updatedAt: now, session };
      this.c.reports.set(id, doc);
      this._emit();
      await this.a.put('reports', id, doc);
      return doc;
    }
    if (prev) {
      const { history: _h, ...snapshot } = prev;
      history.push({ at: prev.updatedAt, by: prev.by, byName: prev.byName, version: prev.version || 1, snapshot });
    }
    const doc = {
      ...r, id,
      version: (prev?.version || 0) + 1,
      createdAt: prev?.createdAt || now,
      updatedAt: now,
      by: this.userId,
      byName: this.prefs().name || '',
      history: history.slice(-HISTORY_KEEP),
      session: session || '',
    };
    this.c.reports.set(id, doc);
    this._emit();
    await this.a.put('reports', id, doc);
    await this.audit(prev ? 'editou' : 'criou', 'reports', id, r.patientId, `relatório de ${r.date}`);
    return doc;
  }

  // ---------- trilha de auditoria (LGPD: registro de alterações importantes) ----------
  async audit(action, entity, entityId, patientId, summary) {
    const now = new Date();
    const month = ymd(now).slice(0, 7);
    const doc = this.get('audit', month) || { id: month, month, entries: [] };
    const entries = [...doc.entries, { at: now.toISOString(), by: this.userId, action, entity, entityId, patientId: patientId || '', summary: String(summary || '').slice(0, 120) }].slice(-AUDIT_KEEP);
    const next = { ...doc, entries };
    this.c.audit.set(month, next);
    try { await this.a.put('audit', month, next); } catch (e) { console.warn('auditoria', e); }
  }

  // ---------- consultas fora da janela em memória ----------
  async fetchRange(col, from, to) {
    const field = COLLECTIONS[col].field || 'date';
    if (from >= this.windowStart) return this.all(col).filter((d) => d[field] >= from && (!to || d[field] <= to));
    return this.a.query(col, field, from, to);
  }

  // ---------- arquivos ----------
  get canUpload() { return this.a.canUpload; }
  upload(blob) { return this.a.upload(blob); }
  /** Endereço local (blob:) do arquivo já decifrado. Enquanto decifra, devolve uma imagem vazia
   *  e redesenha a tela quando o arquivo fica pronto. */
  fileUrl(id) {
    const ready = this.a.urls?.get(id);
    if (ready) return ready;
    this._pending ||= new Set();
    if (!this._pending.has(id)) {
      this._pending.add(id);
      this.a.fileUrl(id).then(() => this._emit()).catch((e) => console.warn('arquivo', e));
    }
    return 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  }
  fileBlob(id) { return this.a.fileBlob(id); }
  saveFile(name, data) { return this.a.saveFile(name, data); }

  // ---------- lançamentos com histórico de correções (financeiro) ----------
  /** Salva guardando a versão anterior em `changes` (quem, quando, o que era). */
  async saveTracked(col, obj, label, reason = '') {
    const prev = obj.id ? this.get(col, obj.id) : null;
    const changes = [...(prev?.changes || [])];
    if (prev) {
      const { changes: _c, ...before } = prev;
      changes.push({ at: new Date().toISOString(), by: this.userId, byName: this.prefs().name || '', reason, before });
    }
    return this.save(col, { ...obj, changes: changes.slice(-40) }, label);
  }

  /** Exclusão rastreável: o lançamento some dos totais, mas continua no histórico. */
  async softDelete(col, id, reason) {
    const d = this.get(col, id);
    if (!d) return;
    await this.saveTracked(col, { ...d, deleted: true, deletedAt: new Date().toISOString(), deletedReason: reason }, `excluído: ${reason}`, reason);
  }

  // ---------- backup / exportação / exclusão segura ----------
  async exportAll() {
    const out = { app: 'CareLife', format: 1, exportedAt: new Date().toISOString(), collections: {} };
    for (const [col, cfg] of Object.entries(COLLECTIONS)) {
      out.collections[col] = cfg.window ? await this.a.query(col, cfg.field, '', '') : this.all(col);
    }
    return out;
  }

  async exportPatient(pid) {
    const all = await this.exportAll();
    const keep = (d) => d.id === pid || d.patientId === pid;
    const out = { ...all, scope: 'patient', collections: {} };
    for (const [col, docs] of Object.entries(all.collections)) {
      if (['settings', 'audit'].includes(col)) continue;
      out.collections[col] = docs.filter(keep);
    }
    return out;
  }

  /** Restaura um backup: grava cada documento (substitui os de mesmo id). */
  async importAll(dump, onProgress) {
    if (dump?.app !== 'CareLife' || !dump.collections) throw new Error('Arquivo não é um backup do CareLife.');
    const jobs = [];
    for (const [col, docs] of Object.entries(dump.collections)) {
      if (!COLLECTIONS[col] || col === 'audit') continue;
      for (const d of docs) if (d?.id) jobs.push([col, d]);
    }
    let done = 0;
    for (const [col, d] of jobs) {
      await this.a.put(col, d.id, d);
      onProgress?.(++done, jobs.length);
    }
    await this.audit('restaurou', 'backup', '', '', `${jobs.length} registros`);
    return jobs.length;
  }

  /** Exclusão definitiva do paciente e de tudo ligado a ele, inclusive arquivos. */
  async deletePatientCascade(pid) {
    const p = this.get('patients', pid);
    const files = [];
    if (p?.photoId) files.push(p.photoId);
    // despesas continuam (são da cuidadora), apenas sem o vínculo com o paciente excluído
    for (const e of this.byPatient('expenses', pid)) await this.save('expenses', { ...e, patientId: '' }, false);
    for (const col of ['doctors', 'contacts', 'care', 'routines', 'meds', 'appts', 'attachments', 'billing', 'charges', 'payments']) {
      for (const d of this.byPatient(col, pid)) {
        if (d.fileId) files.push(d.fileId);
        if (d.photoId) files.push(d.photoId);
        await this.a.remove(col, d.id);
        this.c[col].delete(d.id);
      }
    }
    for (const col of ['reports', 'logs']) {
      const docs = (await this.a.query(col, 'date', '', '')).filter((d) => d.patientId === pid);
      for (const d of docs) { await this.a.remove(col, d.id); this.c[col].delete(d.id); }
    }
    for (const f of files) { try { await this.a.deleteFile(f); } catch {} }
    await this.a.remove('patients', pid);
    this.c.patients.delete(pid);
    this._emit();
    await this.audit('excluiu definitivamente', 'patients', pid, pid, 'paciente e registros');
  }

  /** Encerra a sessão: para as sincronizações e apaga da memória tudo o que foi decifrado. */
  close() {
    for (const u of this.unsubs) { try { u(); } catch {} }
    this.unsubs = [];
    this.listeners.clear();
    for (const k of Object.keys(this.c)) this.c[k] = new Map();
    this.a.close?.();
  }
}
