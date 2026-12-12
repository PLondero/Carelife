// Agenda: visão diária (todas as ocorrências) e lista de compromissos.
import { ctx, on } from '../core/ctx.js';
import { esc, ymd, addDays, fmtDateLong, fmtDate } from '../core/util.js';
import { icon } from '../ui/icons.js';
import { empty } from '../ui/kit.js';
import { agendaFor, APPT_KINDS } from '../domain/schedule.js';
import { itemRow } from './items.js';
import { editAppt } from './editors.js';

const S = () => ctx.store;
const ST = { scheduled: 'Agendado', done: 'Realizado', missed: 'Não compareceu', canceled: 'Cancelado' };

export function apptList(list, { showPatient = true } = {}) {
  return `<ul class="appts">${list.map((a) => {
    const p = S().get('patients', a.patientId);
    return `<li><button class="appt ${a.status || 'scheduled'}" data-act="appt-edit" data-id="${esc(a.id)}">
      <span class="appt-date"><b>${esc(fmtDate(a.date, { day: '2-digit' }))}</b><small>${esc(fmtDate(a.date, { month: 'short' }).replace('.', ''))}</small></span>
      <span class="item-text"><strong>${esc(a.title || APPT_KINDS[a.kind] || 'Compromisso')}</strong>
      <small>${esc([a.time, APPT_KINDS[a.kind], a.professional, a.place].filter(Boolean).join(' · '))}</small>
      <small>${showPatient && p ? esc(p.name) + ' · ' : ''}<span class="badge">${esc(ST[a.status || 'scheduled'])}</span>${Number(a.remindMin) ? ` · ${icon('bell')} lembrete` : ''}</small></span>${icon('next')}</button></li>`;
  }).join('')}</ul>`;
}

export function renderAgenda() {
  const s = S();
  const tab = ctx.ui.agendaTab || 'dia';
  const date = ctx.ui.agendaDate || ymd();
  const f = ctx.ui.agendaPatient || '';
  const pats = s.activePatients();
  const head = `<header class="page-head"><div><h1>Agenda</h1></div><button class="btn primary" data-act="appt-new">${icon('plus')} <span>Compromisso</span></button></header>
  <div class="tabs" role="tablist">${[['dia', 'Dia a dia'], ['compromissos', 'Consultas e compromissos']].map(([k, l]) => `<button role="tab" aria-selected="${tab === k}" class="tab ${tab === k ? 'on' : ''}" data-act="agenda-tab" data-id="${k}">${l}</button>`).join('')}</div>
  ${pats.length > 1 ? `<div class="filter-chips"><button class="chip-btn ${!f ? 'on' : ''}" data-act="agenda-patient" data-id="">Todos</button>${pats.map((p) => `<button class="chip-btn ${f === p.id ? 'on' : ''}" data-act="agenda-patient" data-id="${esc(p.id)}">${esc(p.name.split(' ')[0])}</button>`).join('')}</div>` : ''}`;

  if (!pats.length) return head + empty('calendar', 'Agenda vazia', 'Cadastre um paciente para começar a montar a agenda.', `<button class="btn primary" data-act="patient-new">${icon('plus')} Cadastrar paciente</button>`);

  if (tab === 'compromissos') {
    const all = s.all('appts').filter((a) => (!f || a.patientId === f) && pats.some((p) => p.id === a.patientId));
    const today = ymd();
    const next = all.filter((a) => a.date >= today && a.status !== 'canceled').sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const past = all.filter((a) => a.date < today || a.status === 'canceled').sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)).slice(0, 30);
    return `${head}<div class="two-col"><section class="card"><h2>Próximos</h2>${next.length ? apptList(next, { showPatient: !f }) : '<p class="muted">Nenhum compromisso futuro.</p>'}</section>
      <section class="card"><h2>Anteriores e cancelados</h2>${past.length ? apptList(past, { showPatient: !f }) : '<p class="muted">Nada por aqui ainda.</p>'}</section></div>`;
  }

  const items = agendaFor(s, date, { patientId: f || undefined });
  return `${head}
  <div class="day-nav card">
    <button class="icon-btn" data-act="agenda-day" data-id="-1" aria-label="Dia anterior">${icon('back')}</button>
    <label class="day-pick"><span>${esc(fmtDateLong(date))}</span><input type="date" value="${date}" data-change="agenda-date" aria-label="Escolher data"></label>
    <button class="icon-btn" data-act="agenda-day" data-id="1" aria-label="Próximo dia">${icon('next')}</button>
    ${date !== ymd() ? `<button class="btn ghost sm" data-act="agenda-day" data-id="0">Hoje</button>` : ''}
  </div>
  <section class="card">${items.length ? `<ul class="items">${items.map((i) => itemRow(i, { showPatient: !f && pats.length > 1 })).join('')}</ul>` : empty('calendar', 'Nada programado', 'Não há medicamentos, atividades ou compromissos neste dia.')}</section>`;
}

on('agenda-tab', (ds) => { ctx.ui.agendaTab = ds.id; ctx.rerender(); });
on('agenda-patient', (ds) => { ctx.ui.agendaPatient = ds.id; ctx.rerender(); });
on('agenda-day', (ds) => {
  const n = Number(ds.id);
  ctx.ui.agendaDate = n === 0 ? ymd() : addDays(ctx.ui.agendaDate || ymd(), n);
  ctx.rerender();
});
on('agenda-date', (ds, el) => { if (el.value) { ctx.ui.agendaDate = el.value; ctx.rerender(); } });
on('appt-new', () => editAppt(ctx.route.name === 'paciente' ? ctx.route.id : (ctx.ui.agendaPatient || '')));
on('appt-edit', (ds) => { const a = S().get('appts', ds.id); if (a) editAppt(a.patientId, a); });
