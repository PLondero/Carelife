// Definições de sinais vitais, relatório diário e resumo automático.
// O resumo apenas organiza o que foi registrado: não interpreta nem sugere nada.

import { agendaFor, medStatusLabel, APPT_KINDS } from './schedule.js';
import { fmtDate, hm } from '../core/util.js';

export const VITALS = {
  bp: { label: 'Pressão arterial', unit: 'mmHg', two: true },
  hr: { label: 'Frequência cardíaca', unit: 'bpm' },
  temp: { label: 'Temperatura', unit: '°C' },
  spo2: { label: 'Saturação de O₂', unit: '%' },
  glucose: { label: 'Glicemia', unit: 'mg/dL' },
  weight: { label: 'Peso', unit: 'kg' },
};

export const vitalText = (v) => {
  const d = VITALS[v.type];
  if (!d) return '';
  return `${d.two ? `${v.v1}/${v.v2}` : v.v1} ${d.unit}`;
};

/** Campos do relatório diário, na ordem do formulário. */
export const REPORT_FIELDS = [
  ['food', 'Alimentação realizada'],
  ['water', 'Quantidade de água ingerida'],
  ['hygiene', 'Higiene pessoal'],
  ['medsNote', 'Medicamentos administrados'],
  ['activities', 'Atividades realizadas'],
  ['sleep', 'Qualidade do sono'],
  ['general', 'Estado geral do paciente'],
  ['changes', 'Alterações percebidas'],
  ['occurrences', 'Ocorrências'],
  ['extra', 'Observações adicionais'],
];

/** Monta o resumo do dia a partir dos registros existentes. */
export function dailySummary(store, pid, date) {
  const p = store.get('patients', pid);
  const items = agendaFor(store, date, { patientId: pid });
  const log = store.log(pid, date);
  const rep = store.get('reports', store.logId(pid, date));
  const L = [];
  L.push(`Resumo do dia ${fmtDate(date)} — ${p?.name || ''}`);
  if (rep?.start || rep?.end) L.push(`Acompanhamento: ${rep.start || '?'} às ${rep.end || '?'}`);

  const at = (r) => (r?.at ? hm(new Date(r.at)) : '');
  const meds = items.filter((i) => i.kind === 'med');
  if (meds.length) {
    L.push('', 'Medicamentos:');
    for (const m of meds) {
      let s = `• ${m.time} ${m.title}${m.sub ? ` (${m.sub})` : ''}: ${medStatusLabel(m.status)}`;
      if (m.status === 'done' && m.rec) s += ` às ${at(m.rec)}`;
      if (m.rec?.reason) s += ` — motivo: ${m.rec.reason}`;
      if (m.rec?.notes) s += ` — obs.: ${m.rec.notes}`;
      if (m.status === 'late' || m.status === 'pending') s += ' (sem registro)';
      L.push(s);
    }
  }
  const acts = items.filter((i) => i.kind === 'routine');
  const done = acts.filter((a) => a.status === 'done');
  const missed = acts.filter((a) => a.status === 'missed');
  const open = acts.filter((a) => a.status === 'pending' || a.status === 'late');
  if (acts.length) {
    L.push('', 'Rotina:');
    for (const a of done) L.push(`• ${a.time} ${a.title}: realizado${a.rec?.at ? ` às ${at(a.rec)}` : ''}${a.rec?.notes ? ` — obs.: ${a.rec.notes}` : ''}`);
    for (const a of missed) L.push(`• ${a.time} ${a.title}: não realizado${a.rec?.reason ? ` — motivo: ${a.rec.reason}` : ''}`);
    if (open.length) L.push(`• Sem registro: ${open.map((a) => `${a.time} ${a.title}`).join('; ')}`);
  }
  const vit = [...(log?.vitals || [])].sort((a, b) => a.at.localeCompare(b.at));
  if (vit.length) {
    L.push('', 'Sinais vitais:');
    for (const v of vit) L.push(`• ${hm(new Date(v.at))} ${VITALS[v.type]?.label}: ${vitalText(v)}${v.notes ? ` — ${v.notes}` : ''}`);
  }
  const ap = items.filter((i) => i.kind === 'appt');
  if (ap.length) {
    L.push('', 'Compromissos:');
    for (const a of ap) L.push(`• ${a.time} ${APPT_KINDS[a.ref.kind] || ''} ${a.ref.title || ''}`.trim() + ` — ${a.status === 'done' ? 'realizado' : a.status === 'missed' ? 'não realizado' : 'agendado'}`);
  }
  if (rep) {
    const filled = REPORT_FIELDS.filter(([k]) => rep[k]);
    if (filled.length) {
      L.push('', 'Anotações do relatório:');
      for (const [k, label] of filled) L.push(`• ${label}: ${rep[k]}`);
    }
  }
  if (L.length === 1) L.push('', 'Nenhum registro feito neste dia.');
  return L.join('\n');
}

/** Texto completo de um relatório (para PDF, cópia e compartilhamento). */
export function reportText(store, rep) {
  const p = store.get('patients', rep.patientId);
  const L = [`Relatório diário — ${p?.name || ''}`, `Data: ${fmtDate(rep.date)}`];
  if (rep.start || rep.end) L.push(`Acompanhamento: ${rep.start || '?'} às ${rep.end || '?'}`);
  for (const [k, label] of REPORT_FIELDS) if (rep[k]) L.push('', `${label}:`, rep[k]);
  const log = store.log(rep.patientId, rep.date);
  if (log?.vitals?.length) {
    L.push('', 'Sinais vitais:');
    for (const v of [...log.vitals].sort((a, b) => a.at.localeCompare(b.at))) L.push(`${hm(new Date(v.at))} — ${VITALS[v.type]?.label}: ${vitalText(v)}`);
  }
  if (rep.text) L.push('', 'Relato do dia:', rep.text);
  if (rep.summary) L.push('', 'Resumo dos registros:', rep.summary);
  L.push('', `Registrado por: ${rep.byName || 'cuidadora'} · versão ${rep.version || 1}`);
  return L.join('\n');
}
