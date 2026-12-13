// Regras de agenda: recorrência, ocorrências do dia e status. Funções puras sobre os dados.

import { parseYmd, daysBetween, toMin, ymd, hm, addDays } from '../core/util.js';

export const FREQS = [
  ['daily', 'Todos os dias'],
  ['weekly', 'Dias da semana'],
  ['interval', 'A cada N dias'],
  ['once', 'Data única'],
];

export const freqLabel = (it) => {
  if (it.freq === 'weekly') return 'Semanal: ' + (it.weekdays || []).map((d) => ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][d]).join(', ');
  if (it.freq === 'interval') return `A cada ${it.everyN || 1} dias`;
  if (it.freq === 'once') return 'Data única';
  return 'Todos os dias';
};

export function occursOn(it, date) {
  if (!it || it.active === false) return false;
  if (it.startDate && date < it.startDate) return false;
  if (it.endDate && date > it.endDate) return false;
  switch (it.freq) {
    case 'weekly': return (it.weekdays || []).map(Number).includes(parseYmd(date).getDay());
    case 'interval': {
      const n = Math.max(1, Number(it.everyN) || 1);
      const start = it.startDate || (it.createdAt || '').slice(0, 10) || date;
      const d = daysBetween(start, date);
      return d >= 0 && d % n === 0;
    }
    case 'once': return it.date === date;
    default: return true;
  }
}

export const STATUS = {
  pending: { label: 'Pendente', cls: 'st-pending' },
  late: { label: 'Atrasado', cls: 'st-late' },
  done: { label: 'Realizado', cls: 'st-done' },
  missed: { label: 'Não realizado', cls: 'st-missed' },
};

export const medStatusLabel = (s) => ({ done: 'Administrado', missed: 'Não administrado', late: 'Atrasado', pending: 'Pendente' }[s]);

/** Todas as ocorrências de um dia (medicamentos, rotina e compromissos), em ordem de horário. */
export function agendaFor(store, date, { patientId, now = new Date() } = {}) {
  const today = ymd(now);
  const nowMin = toMin(hm(now));
  const lateAfter = Number(store.prefs().lateAfter) || 30;
  const patients = store.activePatients().filter((p) => !patientId || p.id === patientId);
  const pmap = new Map(patients.map((p) => [p.id, p]));
  const out = [];

  const statusOf = (pid, key, time) => {
    const rec = store.log(pid, date)?.items?.[key];
    if (rec) return { status: rec.status, rec };
    if (date < today) return { status: 'late' };
    if (date === today && time && nowMin > toMin(time) + lateAfter) return { status: 'late' };
    return { status: 'pending' };
  };

  for (const m of store.all('meds')) {
    if (!pmap.has(m.patientId) || !occursOn(m, date)) continue;
    for (const time of m.times || []) {
      const key = `med:${m.id}:${time}`;
      out.push({ kind: 'med', key, time, date, patientId: m.patientId, patient: pmap.get(m.patientId), ref: m,
        title: m.name, sub: [m.dosage, m.qty, m.route].filter(Boolean).join(' · '), ...statusOf(m.patientId, key, time) });
    }
  }
  for (const r of store.all('routines')) {
    if (!pmap.has(r.patientId) || !occursOn(r, date)) continue;
    const key = `rt:${r.id}`;
    out.push({ kind: 'routine', key, time: r.time || '', date, patientId: r.patientId, patient: pmap.get(r.patientId), ref: r,
      title: r.title, sub: r.description || '', ...statusOf(r.patientId, key, r.time) });
  }
  for (const a of store.all('appts')) {
    if (!pmap.has(a.patientId) || a.date !== date || a.status === 'canceled') continue;
    const st = a.status === 'done' ? 'done' : a.status === 'missed' ? 'missed' : 'pending';
    out.push({ kind: 'appt', key: `ap:${a.id}`, time: a.time || '', date, patientId: a.patientId, patient: pmap.get(a.patientId), ref: a,
      title: a.title || APPT_KINDS[a.kind] || 'Compromisso', sub: [a.professional, a.place].filter(Boolean).join(' · '), status: st });
  }
  return out.sort((a, b) => (a.time || '99').localeCompare(b.time || '99') || a.patient.name.localeCompare(b.patient.name));
}

export const APPT_KINDS = {
  consulta: 'Consulta médica',
  exame: 'Exame',
  fisio: 'Fisioterapia',
  terapia: 'Terapia',
  procedimento: 'Procedimento',
  retorno: 'Retorno médico',
  outro: 'Outro compromisso',
};

/** Compromissos de agenda (consultas etc.) entre duas datas. */
export function upcomingAppts(store, from, days = 7) {
  const to = addDays(from, days);
  const alive = new Set(store.activePatients().map((p) => p.id));
  return store.all('appts')
    .filter((a) => alive.has(a.patientId) && a.status !== 'canceled' && a.status !== 'done' && a.date >= from && a.date <= to)
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}

/** Indicadores do painel. */
export function dashboardStats(store, now = new Date()) {
  const date = ymd(now);
  const nowMin = toMin(hm(now));
  const items = agendaFor(store, date, { now });
  const meds = items.filter((i) => i.kind === 'med');
  const routines = items.filter((i) => i.kind === 'routine');
  const prefs = store.prefs();
  const patients = store.activePatients();
  const withItems = new Set(items.map((i) => i.patientId));
  const missingReports = toMin(prefs.reportHour || '19:00') <= nowMin
    ? patients.filter((p) => withItems.has(p.id) && !store.get('reports', store.logId(p.id, date)))
    : [];
  return {
    date, items,
    patients: patients.length,
    today: withItems.size,
    nextMeds: meds.filter((m) => m.status === 'pending').slice(0, 6),
    lateMeds: meds.filter((m) => m.status === 'late'),
    missedMeds: meds.filter((m) => m.status === 'missed'),
    pendingActivities: routines.filter((r) => r.status === 'pending' || r.status === 'late'),
    nextActivities: routines.filter((r) => r.status === 'pending' && toMin(r.time) >= nowMin).slice(0, 5),
    appts: upcomingAppts(store, date, 7),
    priorityCare: store.all('care').filter((c) => c.priority && patients.some((p) => p.id === c.patientId)),
    missingReports,
  };
}
