// Utilitários puros: escape, datas, ids. Sem dependência de DOM ou dados.

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

const pad = (n) => String(n).padStart(2, '0');

/** Data local no formato AAAA-MM-DD (nunca toISOString, que usa UTC). */
export const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hm = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Converte 'AAAA-MM-DD' em Date local (meio-dia, evita bordas de fuso). */
export const parseYmd = (s) => {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12);
};

export const addDays = (s, n) => {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};

export const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);

export const toMin = (t) => {
  const [h, m] = String(t || '0:0').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

export const fmtDate = (s, opts = { day: '2-digit', month: '2-digit', year: 'numeric' }) =>
  s ? parseYmd(s).toLocaleDateString('pt-BR', opts) : '';

export const fmtDateLong = (s) =>
  s ? parseYmd(s).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }) : '';

export const fmtDateTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.toLocaleDateString('pt-BR')} ${hm(d)}`;
};

export const ageFrom = (birth, today = ymd()) => {
  if (!birth) return null;
  const b = parseYmd(birth), t = parseYmd(today);
  let a = t.getFullYear() - b.getFullYear();
  if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
  return a >= 0 ? a : null;
};

export const initials = (name) =>
  String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

export const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export const telHref = (n) => 'tel:' + String(n || '').replace(/[^\d+]/g, '');

export const debounce = (fn, ms = 400) => {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

// ---------- dinheiro (sempre em centavos inteiros, Real brasileiro) ----------
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const fmtBRL = (cents) => BRL.format((Number(cents) || 0) / 100);
/** Aceita "1.234,56", "1234.56", "R$ 200" → centavos; null se inválido. */
export function parseBRL(s) {
  let t = String(s ?? '').replace(/[R$\s]/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
export const centsToInput = (c) => (c == null || c === '' ? '' : ((Number(c) || 0) / 100).toFixed(2).replace('.', ','));
export const monthOf = (d) => String(d || '').slice(0, 7);
export const fmtMonth = (m) => (m ? new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : '');

export const byTime = (a, b) => (a.time || '').localeCompare(b.time || '');
