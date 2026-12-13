// Início: saudação, resumo do dia, "Minha agenda de hoje" e atalhos grandes.
import { ctx, on } from '../core/ctx.js';
import { esc, fmtDateLong, fmtDate, ymd, addDays, fmtBRL } from '../core/util.js';
import { icon } from '../ui/icons.js';
import { empty } from '../ui/kit.js';
import { dashboardStats, APPT_KINDS } from '../domain/schedule.js';
import { summary as finSummary } from '../domain/finance.js';
import { itemRow } from './items.js';
import { editPatient } from './editors.js';

const S = () => ctx.store;

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; };

const KINDS = [['', 'Tudo'], ['med', 'Medicamentos'], ['routine', 'Atividades'], ['appt', 'Consultas']];

const QUICK = [
  ['users', 'Meus pacientes', 'href="#pacientes"', ''],
  ['list', 'Rotinas de hoje', 'href="#agenda"', ''],
  ['pill', 'Medicamentos', 'data-act="quick-meds"', ''],
  ['report', 'Fazer relatório', 'data-act="quick-report"', ''],
  ['money', 'Financeiro', 'href="#financeiro"', ''],
  ['sos', 'Emergência', 'data-act="sos"', 'sos'],
];

export function renderDashboard() {
  const s = S();
  const prefs = s.prefs();
  const first = prefs.name ? `, ${esc(prefs.name.split(' ')[0])}` : '';
  const head = `<header class="page-head hello"><div><p class="eyebrow">${esc(fmtDateLong(ymd()))}</p><h1>${greet()}${first}!</h1><p class="sub-lead">Vamos organizar seus cuidados de hoje?</p></div></header>`;
  const quick = `<nav class="quick" aria-label="Acesso rápido">${QUICK.map(([ic, l, a, cls]) => `<${a.startsWith('href') ? 'a' : 'button'} class="quick-btn ${cls}" ${a}>${icon(ic)}<span>${l}</span></${a.startsWith('href') ? 'a' : 'button'}>`).join('')}</nav>`;
  if (!s.activePatients().length) {
    return head + empty('users', 'Nenhum paciente cadastrado', 'Cadastre o primeiro paciente para montar a rotina, os medicamentos e os relatórios.',
      `<button class="btn primary xl" data-act="patient-new">${icon('plus')} Cadastrar paciente</button>`) + quick;
  }
  const st = dashboardStats(s);
  const fin = finSummary(s);
  const f = ctx.ui.dashFilter || '';
  const k = ctx.ui.dashKind || '';
  const items = st.items.filter((i) => (!f || i.patientId === f) && (!k || i.kind === k));
  const done = st.items.filter((i) => i.status === 'done').length;
  const pct = st.items.length ? Math.round((done / st.items.length) * 100) : 0;
  const tomorrow = addDays(st.date, 1);

  const alerts = [
    ...st.lateMeds.map((m) => ({ t: 'danger', ic: 'pill', txt: `${m.time} — ${m.patient.name.split(' ')[0]}: ${m.title} está atrasado`, act: `data-act="occ-open" data-key="${esc(m.key)}" data-pid="${esc(m.patientId)}" data-date="${esc(m.date)}" data-time="${esc(m.time)}"` })),
    ...st.missingReports.map((p) => ({ t: 'warn', ic: 'report', txt: `Falta o relatório de hoje de ${p.name.split(' ')[0]}`, act: `data-act="report-edit" data-pid="${esc(p.id)}" data-date="${st.date}"` })),
    ...st.appts.filter((a) => a.date <= tomorrow).map((a) => ({ t: 'info', ic: 'steth', txt: `${a.date === st.date ? 'Hoje' : 'Amanhã'} ${a.time || ''} — ${s.get('patients', a.patientId)?.name.split(' ')[0] || ''}: ${APPT_KINDS[a.kind] || 'compromisso'}`, act: `data-act="appt-edit" data-id="${esc(a.id)}"` })),
    ...(fin.overdue ? [{ t: 'warn', ic: 'money', txt: `Pagamentos atrasados: ${fmtBRL(fin.overdue)}`, act: 'data-act="go-receber"' }] : []),
    ...st.priorityCare.map((c) => ({ t: 'care', ic: 'shield', txt: `${s.get('patients', c.patientId)?.name.split(' ')[0]}: ${c.category} — ${c.text}`, act: `data-act="open-patient" data-id="${esc(c.patientId)}"` })),
  ];

  const stats = [
    ['users', st.patients, 'Pacientes cadastrados', 'href="#pacientes"', ''],
    ['heart', st.today, 'Sob cuidado hoje', 'href="#agenda"', ''],
    ['pill', st.nextMeds.length, 'Próximos medicamentos', 'data-act="dash-kind" data-id="med"', st.lateMeds.length ? 'bad' : ''],
    ['list', st.pendingActivities.length, 'Atividades pendentes', 'data-act="dash-kind" data-id="routine"', ''],
    ['steth', st.appts.length, 'Consultas em 7 dias', 'href="#agenda"', ''],
    ['money', fin.pendingCount, 'Pagamentos pendentes', 'data-act="go-receber"', fin.overdue ? 'bad' : ''],
  ];

  const pats = s.activePatients();
  return `${head}
  <section class="stats six" aria-label="Resumo">
    ${stats.map(([ic, n, l, a, cls]) => { const tag = a.startsWith('href') ? 'a' : 'button'; return `<${tag} class="stat ${cls}" ${a}>${icon(ic)}<span class="sv"><b>${n}</b><span>${l}</span></span></${tag}>`; }).join('')}
  </section>
  ${quick}
  ${alerts.length ? `<section class="card alerts" aria-label="Avisos"><h2>${icon('bell')} Avisos</h2><ul>${alerts.slice(0, 8).map((a) => `<li><button class="alert ${a.t}" ${a.act}>${icon(a.ic)}<span>${esc(a.txt)}</span>${icon('next')}</button></li>`).join('')}</ul>${alerts.length > 8 ? `<p class="muted">+ ${alerts.length - 8} avisos</p>` : ''}</section>` : ''}
  <div class="dash-grid">
    <section class="card today" aria-label="Minha agenda de hoje">
      <div class="card-head"><h2>Minha agenda de hoje</h2><span class="progress" title="${done} de ${st.items.length} feitos"><span style="width:${pct}%"></span></span><small>${done} de ${st.items.length} feitos</small></div>
      <div class="filter-chips" role="group" aria-label="Mostrar">${KINDS.map(([v, l]) => `<button class="chip-btn ${k === v ? 'on' : ''}" data-act="dash-kind" data-id="${v}">${l}</button>`).join('')}</div>
      ${pats.length > 1 ? `<div class="filter-chips" role="group" aria-label="Filtrar por paciente"><button class="chip-btn ${!f ? 'on' : ''}" data-act="dash-filter" data-id="">Todos os pacientes</button>${pats.map((p) => `<button class="chip-btn ${f === p.id ? 'on' : ''}" data-act="dash-filter" data-id="${esc(p.id)}">${esc(p.name.split(' ')[0])}</button>`).join('')}</div>` : ''}
      ${items.length ? `<ul class="items">${items.map((i) => itemRow(i, { showPatient: true })).join('')}</ul>` : empty('calendar', 'Nada para mostrar aqui hoje', 'Adicione atividades da rotina e medicamentos no cadastro do paciente.')}
    </section>
    <aside class="side-col">
      <section class="card"><h2>${icon('steth')} Consultas marcadas</h2>${st.appts.length ? `<ul class="mini">${st.appts.slice(0, 5).map((a) => `<li><b>${esc(fmtDate(a.date, { day: '2-digit', month: '2-digit' }))}</b><span>${esc(APPT_KINDS[a.kind] || '')} ${a.time ? `· ${esc(a.time)}` : ''}<small>${esc(a.place || a.professional || '')}</small></span><em>${esc(s.get('patients', a.patientId)?.name.split(' ')[0] || '')}</em></li>`).join('')}</ul>` : '<p class="muted">Nenhuma consulta nos próximos 7 dias.</p>'}<button class="btn ghost" data-act="appt-new">${icon('plus')} Marcar consulta</button></section>
    </aside>
  </div>`;
}

on('dash-filter', (ds) => { ctx.ui.dashFilter = ds.id; ctx.rerender(); });
on('dash-kind', (ds) => { ctx.ui.dashKind = ds.id; ctx.rerender(); requestAnimationFrame(() => document.querySelector('.today')?.scrollIntoView({ block: 'start', behavior: 'smooth' })); });
on('go-receber', () => { ctx.ui.finTab = 'receber'; ctx.go('financeiro'); });
on('quick-meds', () => { ctx.ui.dashKind = 'med'; ctx.rerender(); requestAnimationFrame(() => document.querySelector('.today')?.scrollIntoView({ block: 'start' })); });
on('quick-report', () => ctx.go('relatorios'));
on('patient-new', () => editPatient());
on('open-patient', (ds) => ctx.go('paciente-' + ds.id));
