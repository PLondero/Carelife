// Financeiro: quanto a cuidadora recebe por paciente, o que falta receber e as despesas.
import { ctx, on } from '../core/ctx.js';
import { esc, ymd, fmtDate, fmtDateTime, fmtBRL, parseBRL, centsToInput, monthOf, fmtMonth, addDays, norm } from '../core/util.js';
import { icon } from '../ui/icons.js';
import { openForm, confirmBox, askText, toast, empty, friendlyError, sheet } from '../ui/kit.js';
import { CHARGE_TYPES, PAY_FREQ, METHODS, EXP_CATS, CHARGE_STATUS, estimate, chargeState, openCharges, summary, patientFinance, proposeCharge, overlapping, periodReport } from '../domain/finance.js';
import { buildPdf } from '../domain/pdf.js';

const S = () => ctx.store;
const opts = (o) => Object.entries(o);
const pname = (id) => S().get('patients', id)?.name || 'Paciente excluído';
const TABS = [['resumo', 'Resumo'], ['receber', 'A receber'], ['recebimentos', 'Recebimentos'], ['despesas', 'Minhas despesas'], ['relatorio', 'Relatório'], ['combinados', 'Valores por paciente']];

const money = (k, label, req = true) => ({ k, label, type: 'money', req, ph: 'Ex.: 200,00' });

function statusBadge(st) {
  const cls = { pago: 'st-done', pendente: 'st-pending', parcial: 'st-late', atrasado: 'st-missed' }[st.status];
  return `<span class="badge ${cls}">${CHARGE_STATUS[st.status]}${st.status === 'atrasado' && st.partial ? ' · pago em parte' : ''}</span>`;
}

// ---------------- página ----------------
export function renderFinance() {
  const tab = ctx.ui.finTab || 'resumo';
  const pats = S().activePatients();
  const head = `<header class="page-head"><div><h1>Financeiro</h1><p class="muted">Quanto você recebe, quanto falta receber e suas despesas.</p></div></header>
  <div class="quick-row">
    <button class="btn primary lg" data-act="pay-new">${icon('plus')} Registrar pagamento</button>
    <button class="btn ghost lg" data-act="charge-new">${icon('report')} Nova cobrança</button>
    <button class="btn ghost lg" data-act="exp-new">${icon('money')} Nova despesa</button>
  </div>
  <nav class="tabs scroll" role="tablist">${TABS.map(([k, l]) => `<button role="tab" aria-selected="${tab === k}" class="tab ${tab === k ? 'on' : ''}" data-act="fin-tab" data-id="${k}">${l}</button>`).join('')}</nav>`;
  if (!pats.length && !S().all('expenses').length) return head + empty('users', 'Cadastre um paciente primeiro', 'O Financeiro usa os pacientes que você já cadastrou. Não é preciso cadastrar de novo.', `<button class="btn primary lg" data-act="patient-new">${icon('plus')} Cadastrar paciente</button>`);
  const body = { resumo: tabResumo, receber: tabReceber, recebimentos: tabRecebimentos, despesas: tabDespesas, relatorio: tabRelatorio, combinados: tabCombinados }[tab]();
  return `${head}<div class="tab-body">${body}</div>`;
}
on('fin-tab', (ds) => { ctx.ui.finTab = ds.id; ctx.rerender(); });

function kpis(sm) {
  return `<section class="kpis" aria-label="Resumo do mês">
    <div class="kpi good"><span>Recebido em ${esc(fmtMonth(sm.month))}</span><b>${fmtBRL(sm.received)}</b></div>
    <div class="kpi"><span>A receber</span><b>${fmtBRL(sm.toReceive)}</b></div>
    <div class="kpi ${sm.overdue ? 'bad' : ''}"><span>Atrasado</span><b>${fmtBRL(sm.overdue)}</b></div>
    <div class="kpi"><span>Previsão do mês</span><b>${fmtBRL(sm.forecast)}</b><small>recebido + cobranças que vencem até o fim do mês</small></div>
  </section>`;
}

function tabResumo() {
  const s = S();
  const sm = summary(s);
  const pats = s.activePatients();
  return `${kpis(sm)}
  <section class="card"><h2>${icon('heart')} Resultado do mês</h2>
    <div class="result">
      <div><span>Total recebido</span><b class="pos">${fmtBRL(sm.received)}</b></div>
      <div><span>Total pendente</span><b>${fmtBRL(sm.toReceive + sm.overdue)}</b></div>
      <div><span>Despesas (profissionais ${fmtBRL(sm.expensesProf)} · pessoais ${fmtBRL(sm.expensesPessoal)})</span><b class="neg">− ${fmtBRL(sm.expenses)}</b></div>
      <div class="total"><span>Resultado líquido estimado</span><b>${fmtBRL(sm.net)}</b></div>
    </div>
    <p class="hint">Resultado líquido = total recebido − despesas registradas. Valores pendentes não entram como recebidos.</p></section>
  <section class="card"><h2>${icon('users')} Por paciente</h2>
    ${pats.length ? `<ul class="fin-pats">${pats.map((p) => {
      const f = patientFinance(s, p.id);
      return `<li><button data-act="fin-patient" data-id="${esc(p.id)}"><strong>${esc(p.name)}</strong>
        <span>${f.billing?.amount ? `${fmtBRL(f.billing.amount)} · ${esc(CHARGE_TYPES[f.billing.chargeType] || '')}` : 'Valor ainda não combinado'}</span>
        <span>Recebido: <b class="pos">${fmtBRL(f.received)}</b> · Falta receber: <b>${fmtBRL(f.pending)}</b></span>
        ${f.nextDue ? `<span>Próximo vencimento: ${fmtDate(f.nextDue.dueDate)}</span>` : ''}</button></li>`;
    }).join('')}</ul>` : '<p class="muted">Nenhum paciente ativo.</p>'}</section>`;
}

function chargeRows(list) {
  return `<ul class="fin-list">${list.map((c) => {
    const st = chargeState(S(), c);
    return `<li class="${st.status === 'atrasado' ? 'late' : ''}"><div class="fin-main"><strong>${esc(pname(c.patientId))}</strong>
      <span>${esc(c.description || 'Cobrança')}</span>
      <span>Vence em <b>${fmtDate(c.dueDate)}</b> · Valor ${fmtBRL(c.amount)} · Recebido ${fmtBRL(st.paid)} · <b>Falta ${fmtBRL(st.balance)}</b></span>
      ${statusBadge(st)}</div>
      <div class="fin-acts">${st.balance > 0 ? `<button class="btn primary" data-act="pay-new" data-charge="${esc(c.id)}">${icon('check')} Registrar pagamento</button>` : ''}
      <button class="btn ghost" data-act="charge-edit" data-id="${esc(c.id)}">${icon('edit')} Corrigir</button></div></li>`;
  }).join('')}</ul>`;
}

function tabReceber() {
  const s = S();
  const open = openCharges(s);
  const late = open.filter((c) => c.status === 'atrasado');
  const rest = open.filter((c) => c.status !== 'atrasado');
  const paidRecent = s.all('charges').filter((c) => !c.deleted && chargeState(s, c).status === 'pago').sort((a, b) => b.dueDate.localeCompare(a.dueDate)).slice(0, 10);
  return `${late.length ? `<section class="card danger-card"><h2>${icon('alert')} Atrasados</h2>${chargeRows(late)}</section>` : ''}
  <section class="card"><div class="card-head"><h2>${icon('calendar')} Contas a receber</h2><button class="btn ghost" data-act="charge-new">${icon('plus')} Nova cobrança</button></div>
    ${rest.length ? chargeRows(rest) : '<p class="muted">Nenhuma cobrança em aberto. Crie uma cobrança a partir do valor combinado com cada paciente.</p>'}</section>
  ${paidRecent.length ? `<section class="card"><h2>${icon('check')} Cobranças quitadas recentes</h2>${chargeRows(paidRecent)}</section>` : ''}`;
}

function tabRecebimentos() {
  const s = S();
  const f = ctx.ui.payF ||= { pid: '', month: '', year: String(new Date().getFullYear()), method: '', showDeleted: false };
  const years = [...new Set(s.all('payments').map((p) => p.date.slice(0, 4)).concat(String(new Date().getFullYear())))].sort().reverse();
  const list = s.all('payments').filter((p) => (f.showDeleted || !p.deleted) && (!f.pid || p.patientId === f.pid) && (!f.year || p.date.startsWith(f.year)) && (!f.month || monthOf(p.date).slice(5) === f.month) && (!f.method || p.method === f.method))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const total = list.filter((p) => !p.deleted).reduce((a, p) => a + p.amount, 0);
  const months = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
  return `<section class="card"><h2>${icon('history')} Histórico de recebimentos</h2>
    <div class="filters">
      <label class="field"><span>Paciente</span><select data-change="payf" data-k="pid"><option value="">Todos</option>${s.all('patients').map((p) => `<option value="${esc(p.id)}" ${f.pid === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Mês</span><select data-change="payf" data-k="month"><option value="">Todos</option>${months.map((m) => `<option value="${m}" ${f.month === m ? 'selected' : ''}>${new Date(2000, Number(m) - 1, 1).toLocaleDateString('pt-BR', { month: 'long' })}</option>`).join('')}</select></label>
      <label class="field"><span>Ano</span><select data-change="payf" data-k="year"><option value="">Todos</option>${years.map((y) => `<option ${f.year === y ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <label class="field"><span>Forma de pagamento</span><select data-change="payf" data-k="method"><option value="">Todas</option>${opts(METHODS).map(([k, l]) => `<option value="${k}" ${f.method === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
    <label class="check"><input type="checkbox" data-change="payf" data-k="showDeleted" ${f.showDeleted ? 'checked' : ''}><span>Mostrar lançamentos excluídos</span></label>
    <p class="total-line">Total filtrado: <b>${fmtBRL(total)}</b> em ${list.filter((p) => !p.deleted).length} recebimento(s)</p>
    ${list.length ? `<ul class="fin-list">${list.map((p) => {
      const ch = p.chargeId ? s.get('charges', p.chargeId) : null;
      return `<li class="${p.deleted ? 'deleted' : ''}"><div class="fin-main"><strong>${fmtBRL(p.amount)} · ${esc(pname(p.patientId))}</strong>
        <span>${fmtDate(p.date)} · ${esc(METHODS[p.method] || '')}${p.periodLabel ? ` · ${esc(p.periodLabel)}` : ''}</span>
        ${ch ? `<span>Cobrança: ${esc(ch.description || '')} ${statusBadge(chargeState(s, ch))}</span>` : '<span>Pagamento avulso</span>'}
        ${p.notes ? `<span class="muted">${esc(p.notes)}</span>` : ''}
        ${p.deleted ? `<span class="badge st-missed">Excluído em ${fmtDateTime(p.deletedAt)}: ${esc(p.deletedReason || '')}</span>` : ''}
        ${p.changes?.length ? `<details><summary>Alterações (${p.changes.length})</summary><ul>${p.changes.map((c) => `<li>${fmtDateTime(c.at)}${c.byName ? ` · ${esc(c.byName)}` : ''}: era ${fmtBRL(c.before.amount)} em ${fmtDate(c.before.date)}${c.reason ? ` — ${esc(c.reason)}` : ''}</li>`).join('')}</ul></details>` : ''}</div>
        ${p.deleted ? '' : `<div class="fin-acts"><button class="btn ghost" data-act="pay-edit" data-id="${esc(p.id)}">${icon('edit')} Corrigir</button><button class="btn danger-ghost" data-act="pay-del" data-id="${esc(p.id)}">${icon('trash')} Excluir</button></div>`}</li>`;
    }).join('')}</ul>` : '<p class="muted">Nenhum recebimento com estes filtros.</p>'}</section>`;
}
on('payf', (ds, el) => { ctx.ui.payF[ds.k] = el.type === 'checkbox' ? el.checked : el.value; ctx.rerender(); });

function tabDespesas() {
  const s = S();
  const f = ctx.ui.expF ||= { month: monthOf(ymd()), kind: '' };
  const list = s.all('expenses').filter((e) => !e.deleted && (!f.month || monthOf(e.date) === f.month) && (!f.kind || (e.kind || 'profissional') === f.kind)).sort((a, b) => b.date.localeCompare(a.date));
  const prof = list.filter((e) => e.kind !== 'pessoal').reduce((a, e) => a + e.amount, 0);
  const pess = list.filter((e) => e.kind === 'pessoal').reduce((a, e) => a + e.amount, 0);
  return `<section class="card"><div class="card-head"><h2>${icon('download')} Minhas despesas</h2><button class="btn primary" data-act="exp-new">${icon('plus')} Nova despesa</button></div>
    <div class="filters"><label class="field"><span>Mês</span><input type="month" value="${esc(f.month)}" data-change="expf" data-k="month"></label>
    <label class="field"><span>Tipo</span><select data-change="expf" data-k="kind"><option value="">Todas</option><option value="profissional" ${f.kind === 'profissional' ? 'selected' : ''}>Profissionais</option><option value="pessoal" ${f.kind === 'pessoal' ? 'selected' : ''}>Pessoais</option></select></label></div>
    <div class="result two"><div><span>Profissionais</span><b>${fmtBRL(prof)}</b></div><div><span>Pessoais</span><b>${fmtBRL(pess)}</b></div></div>
    ${list.length ? `<ul class="fin-list">${list.map((e) => `<li><div class="fin-main"><strong>${fmtBRL(e.amount)} · ${esc(e.description)}</strong>
      <span>${fmtDate(e.date)} · ${esc(EXP_CATS[e.category] || '')} · ${e.kind === 'pessoal' ? 'Pessoal' : 'Profissional'}${e.patientId ? ` · ${esc(pname(e.patientId))}` : ''}</span>${e.notes ? `<span class="muted">${esc(e.notes)}</span>` : ''}</div>
      <div class="fin-acts"><button class="btn ghost" data-act="exp-edit" data-id="${esc(e.id)}">${icon('edit')} Corrigir</button><button class="btn danger-ghost" data-act="exp-del" data-id="${esc(e.id)}">${icon('trash')} Excluir</button></div></li>`).join('')}</ul>` : '<p class="muted">Nenhuma despesa neste período.</p>'}</section>`;
}
on('expf', (ds, el) => { ctx.ui.expF[ds.k] = el.value; ctx.rerender(); });

function tabRelatorio() {
  const f = ctx.ui.finRep ||= { from: `${monthOf(ymd())}-01`, to: ymd() };
  const r = periodReport(S(), f.from, f.to);
  return `<section class="card"><div class="card-head"><h2>${icon('report')} Relatório financeiro</h2><button class="btn primary" data-act="fin-pdf">${icon('download')} Baixar PDF</button></div>
    <div class="filters"><label class="field"><span>De</span><input type="date" value="${f.from}" data-change="finrep" data-k="from"></label><label class="field"><span>Até</span><input type="date" value="${f.to}" data-change="finrep" data-k="to"></label>
    <div class="field"><span>Atalhos</span><div class="row-btns tight"><button class="btn ghost sm" data-act="finrep-preset" data-id="month">Este mês</button><button class="btn ghost sm" data-act="finrep-preset" data-id="year">Este ano</button></div></div></div>
    <div class="result">
      ${Object.entries(r.byPatient).map(([pid, v]) => `<div><span>Recebido de ${esc(pname(pid))}</span><b>${fmtBRL(v)}</b></div>`).join('') || '<div><span>Nenhum recebimento no período</span><b>—</b></div>'}
      <div class="total"><span>Total recebido no período</span><b class="pos">${fmtBRL(r.received)}</b></div>
      <div><span>Total recebido em ${r.to.slice(0, 4)}</span><b>${fmtBRL(r.yearReceived)}</b></div>
      <div><span>Pagamentos pendentes (hoje)</span><b>${fmtBRL(r.pending)}</b></div>
      <div><span>Despesas no período</span><b class="neg">− ${fmtBRL(r.expenses)}</b></div>
      <div class="total"><span>Resultado líquido</span><b>${fmtBRL(r.net)}</b></div>
    </div></section>`;
}
on('finrep', (ds, el) => { ctx.ui.finRep[ds.k] = el.value; ctx.rerender(); });
on('finrep-preset', (ds) => {
  const t = ymd();
  ctx.ui.finRep = ds.id === 'year' ? { from: `${t.slice(0, 4)}-01-01`, to: t } : { from: `${monthOf(t)}-01`, to: t };
  ctx.rerender();
});

on('fin-pdf', async () => {
  const f = ctx.ui.finRep;
  const r = periodReport(S(), f.from, f.to);
  const L = [`Período: ${fmtDate(r.from)} a ${fmtDate(r.to)}`, '', 'Recebido por paciente:'];
  for (const [pid, v] of Object.entries(r.byPatient)) L.push(`• ${pname(pid)}: ${fmtBRL(v)}`);
  if (!Object.keys(r.byPatient).length) L.push('• Nenhum recebimento no período');
  L.push('', `Total recebido no período: ${fmtBRL(r.received)}`, `Total recebido em ${r.to.slice(0, 4)}: ${fmtBRL(r.yearReceived)}`, '', 'Pagamentos pendentes:');
  for (const c of r.openList) L.push(`• ${pname(c.patientId)} — ${c.description || 'cobrança'} — vence ${fmtDate(c.dueDate)} — falta ${fmtBRL(c.balance)}${c.status === 'atrasado' ? ' (ATRASADO)' : ''}`);
  if (!r.openList.length) L.push('• Nenhum');
  L.push('', 'Recebimentos:');
  for (const p of r.payments.sort((a, b) => a.date.localeCompare(b.date))) L.push(`• ${fmtDate(p.date)} — ${pname(p.patientId)} — ${fmtBRL(p.amount)} — ${METHODS[p.method] || ''}`);
  L.push('', `Despesas: ${fmtBRL(r.expenses)} (profissionais ${fmtBRL(r.expProf)}, pessoais ${fmtBRL(r.expPessoal)})`);
  for (const [k, v] of Object.entries(r.expByCat)) L.push(`• ${EXP_CATS[k] || k}: ${fmtBRL(v)}`);
  L.push('', `Resultado líquido (recebido − despesas): ${fmtBRL(r.net)}`);
  try {
    const blob = await buildPdf('Relatório financeiro', L.join('\n'));
    await S().saveFile(`financeiro-${r.from}-a-${r.to}.pdf`, blob);
    toast('PDF gerado.', 'ok');
  } catch (e) { if (e?.code !== 'declined') toast(friendlyError(e), 'error'); }
});

function tabCombinados() {
  const s = S();
  const pats = s.activePatients();
  return `<section class="card"><h2>${icon('users')} Valores combinados por paciente</h2>
    <p class="muted">Cada paciente pode ter valor e condições próprias. Nada é cobrado automaticamente: você confirma cada cobrança.</p>
    <ul class="fin-list">${pats.map((p) => billingCard(p)).join('')}</ul></section>`;
}

export function billingCard(p) {
  const b = S().get('billing', p.id);
  const e = estimate(b);
  return `<li><div class="fin-main"><strong>${esc(p.name)}</strong>
    ${b?.amount ? `<span>${fmtBRL(b.amount)} · ${esc(CHARGE_TYPES[b.chargeType])}${b.qtyPerWeek && ['hora', 'diaria', 'atendimento'].includes(b.chargeType) ? ` · ${esc(b.qtyPerWeek)}× por semana` : ''} · pagamento ${esc((PAY_FREQ[b.payFreq] || '').toLowerCase())}${b.payFreq === 'mensal' && b.dueDay ? ` (dia ${esc(b.dueDay)})` : ''}</span>
      <span>Previsão semanal: <b>${fmtBRL(e.weekly)}</b> · Previsão mensal (4 semanas): <b>${fmtBRL(e.monthly)}</b></span>${b.method ? `<span>Forma: ${esc(METHODS[b.method])}</span>` : ''}${b.notes ? `<span class="muted">${esc(b.notes)}</span>` : ''}` : '<span>Valor ainda não combinado.</span>'}</div>
    <div class="fin-acts"><button class="btn ${b?.amount ? 'ghost' : 'primary'}" data-act="billing-edit" data-id="${esc(p.id)}">${icon('edit')} ${b?.amount ? 'Alterar' : 'Definir valor'}</button>
    ${b?.amount ? `<button class="btn ghost" data-act="charge-propose" data-id="${esc(p.id)}">${icon('plus')} Gerar próxima cobrança</button>` : ''}</div></li>`;
}

// ---------------- formulários ----------------
on('fin-patient', (ds) => { ctx.ui.patientTab = { ...(ctx.ui.patientTab || {}), [ds.id]: 'financeiro' }; ctx.go('paciente-' + ds.id); });

on('billing-edit', (ds) => {
  const b = S().get('billing', ds.id) || { chargeType: 'diaria', payFreq: 'mensal', method: 'pix' };
  openForm({
    title: `Valor combinado · ${pname(ds.id)}`,
    values: { ...b, amount: centsToInput(b.amount) },
    fields: [
      { k: 'amount', label: 'Valor cobrado', type: 'money', req: true, ph: 'Ex.: 200,00' },
      { k: 'chargeType', label: 'Tipo de cobrança', type: 'select', options: opts(CHARGE_TYPES) },
      { k: 'qtyPerWeek', label: 'Quantas vezes por semana', type: 'number', def: 1, hint: 'Na cobrança por hora: quantas horas por semana.', when: (v) => ['hora', 'diaria', 'atendimento'].includes(v.chargeType) },
      { k: 'customDesc', label: 'Como funciona o valor personalizado', full: true, when: (v) => v.chargeType === 'personalizado' },
      { k: 'payFreq', label: 'Frequência de pagamento', type: 'select', options: opts(PAY_FREQ) },
      { k: 'dueDay', label: 'Dia do vencimento', type: 'number', hint: 'Ex.: 5 para todo dia 5.', when: (v) => v.payFreq === 'mensal' },
      { k: 'method', label: 'Forma de pagamento', type: 'select', options: opts(METHODS) },
      { k: 'notes', label: 'Observações', type: 'textarea', full: true, rows: 2 },
    ],
    onSave: async (v) => {
      const amount = parseBRL(v.amount);
      if (amount == null) throw new Error('Confira o valor: use números, por exemplo 200,00.');
      await S().saveTracked('billing', { ...(S().get('billing', ds.id) || {}), ...v, amount, qtyPerWeek: Number(v.qtyPerWeek) || 0, dueDay: Number(v.dueDay) || '', id: ds.id, patientId: ds.id }, `valor combinado ${fmtBRL(amount)}`);
      toast('Valor combinado salvo.', 'ok');
    },
  });
});

function chargeFields(pid) {
  return [
    ...(pid ? [] : [{ k: 'patientId', label: 'Paciente', type: 'select', req: true, full: true, options: S().activePatients().map((p) => [p.id, p.name]) }]),
    { k: 'description', label: 'Descrição', full: true, ph: 'Ex.: Mensalidade de março' },
    { k: 'periodFrom', label: 'Período: de', type: 'date', req: true, def: ymd() },
    { k: 'periodTo', label: 'Período: até', type: 'date', req: true, def: ymd() },
    money('amount', 'Valor'),
    { k: 'dueDate', label: 'Vencimento', type: 'date', req: true, def: ymd() },
    { k: 'notes', label: 'Observações', type: 'textarea', full: true, rows: 2 },
  ];
}

function openChargeForm(pid, c, preset) {
  if (!S().activePatients().length) { toast('Cadastre um paciente primeiro.', 'error'); return; }
  const base = c || preset || {};
  openForm({
    title: c ? 'Corrigir cobrança' : 'Nova cobrança',
    fields: chargeFields(c ? c.patientId : pid), values: { ...base, amount: centsToInput(base.amount) },
    intro: preset && !c ? '<p class="note">Confira os valores sugeridos a partir do combinado antes de salvar.</p>' : '',
    onSave: async (v) => {
      const amount = parseBRL(v.amount);
      if (!amount) throw new Error('Confira o valor da cobrança.');
      if (v.periodTo < v.periodFrom) throw new Error('A data final do período é anterior à inicial.');
      const doc = { ...(c || {}), ...v, amount, patientId: c?.patientId || pid || v.patientId, date: v.dueDate };
      const dup = overlapping(S(), doc);
      if (dup) throw new Error(`Já existe uma cobrança para este período (${dup.description || fmtDate(dup.dueDate)}). Corrija a existente para não cobrar em dobro.`);
      let reason = '';
      if (c) { reason = await askText('Motivo da correção', 'Por que está corrigindo esta cobrança?'); if (!reason) throw new Error('Informe o motivo da correção.'); }
      await S().saveTracked('charges', doc, `cobrança ${fmtBRL(amount)}`, reason);
      toast(c ? 'Cobrança corrigida.' : 'Cobrança criada.', 'ok');
    },
    onDelete: c && (async () => {
      const paid = chargeState(S(), c).paid;
      if (paid) { toast('Esta cobrança já tem pagamentos. Exclua ou corrija os pagamentos antes.', 'error'); return false; }
      const reason = await askText('Excluir cobrança', 'Motivo da exclusão (fica registrado)');
      if (!reason) return false;
      await S().softDelete('charges', c.id, reason); toast('Cobrança excluída. O registro fica no histórico.'); return true;
    }),
  });
}

on('charge-new', () => openChargeForm(ctx.route.name === 'paciente' ? ctx.route.id : ''));
on('charge-edit', (ds) => { const c = S().get('charges', ds.id); if (c) openChargeForm(c.patientId, c); });
on('charge-propose', async (ds) => {
  const p = proposeCharge(S(), ds.id);
  if (!p) { toast('Defina primeiro o valor combinado.', 'error'); return; }
  openChargeForm(ds.id, null, p);
});

/** Registrar pagamento: paciente → valor → confirmar. Preenche com o que já está cadastrado. */
function openPaymentForm({ pid = '', chargeId = '', pay = null } = {}) {
  const s = S();
  const pats = s.activePatients();
  if (!pats.length) { toast('Cadastre um paciente primeiro.', 'error'); return; }
  const charge = chargeId ? s.get('charges', chargeId) : null;
  pid = pay?.patientId || charge?.patientId || pid || (pats.length === 1 ? pats[0].id : '');
  const chargeOpts = (p) => [['', 'Pagamento avulso (sem cobrança)'], ...openCharges(s, p).concat(pay?.chargeId && !openCharges(s, p).some((c) => c.id === pay.chargeId) ? [{ ...s.get('charges', pay.chargeId), balance: 0 }] : []).map((c) => [c.id, `${c.description || 'Cobrança'} · vence ${fmtDate(c.dueDate)} · falta ${fmtBRL(c.balance)}`])];
  const suggest = (p, cid) => {
    const c = cid ? openCharges(s, p).find((x) => x.id === cid) : null;
    const b = s.get('billing', p);
    return { amount: c ? c.balance : b?.amount || '', method: b?.method || 'pix', periodLabel: c?.description || '' };
  };
  const firstCharge = charge?.id ?? (pid ? openCharges(s, pid)[0]?.id || '' : '');
  const sg = pid ? suggest(pid, firstCharge) : {};
  const values = pay ? { ...pay, amount: centsToInput(pay.amount) } : { patientId: pid, chargeId: firstCharge, date: ymd(), ...sg, amount: centsToInput(sg.amount) };
  const fields = [
    { k: 'patientId', label: '1. Paciente', type: 'select', req: true, full: true, options: [['', 'Escolha o paciente'], ...pats.map((p) => [p.id, p.name])] },
    { k: 'chargeId', label: 'Referente a', type: 'select', full: true, options: pid ? chargeOpts(pid) : [['', 'Pagamento avulso (sem cobrança)']] },
    money('amount', '2. Valor recebido'),
    { k: 'date', label: 'Data do recebimento', type: 'date', req: true },
    { k: 'method', label: 'Forma de pagamento', type: 'select', options: opts(METHODS) },
    { k: 'periodLabel', label: 'Período referente', ph: 'Ex.: semana de 02 a 08/03' },
    { k: 'notes', label: 'Observações', type: 'textarea', full: true, rows: 2 },
  ];
  const sh = openForm({
    title: pay ? 'Corrigir pagamento' : 'Registrar pagamento', fields, values,
    saveLabel: pay ? 'Salvar correção' : '3. Confirmar recebimento',
    onSave: async (v) => {
      const amount = parseBRL(v.amount);
      if (!amount) throw new Error('Informe o valor recebido, por exemplo 200,00.');
      if (!v.patientId) throw new Error('Escolha o paciente.');
      if (v.chargeId) {
        const c = s.get('charges', v.chargeId);
        if (c?.patientId !== v.patientId) throw new Error('Esta cobrança é de outro paciente.');
        const st = chargeState(s, c);
        const already = pay?.chargeId === v.chargeId ? st.paid - pay.amount : st.paid;
        if (already + amount > c.amount && !(await confirmBox(`O valor passa do que falta nesta cobrança (${fmtBRL(c.amount - already)}). Registrar mesmo assim?`, { ok: 'Registrar' }))) throw new Error('Ajuste o valor.');
      }
      let reason = '';
      if (pay) { reason = await askText('Motivo da correção', 'Por que está corrigindo este pagamento?'); if (!reason) throw new Error('Informe o motivo da correção.'); }
      await s.saveTracked('payments', { ...(pay || {}), ...v, amount, status: 'pago' }, `recebimento ${fmtBRL(amount)}`, reason);
      const c = v.chargeId ? s.get('charges', v.chargeId) : null;
      const st = c ? chargeState(s, c) : null;
      toast(pay ? 'Pagamento corrigido.' : `Pagamento de ${fmtBRL(amount)} registrado${st ? ` · cobrança ${CHARGE_STATUS[st.status].toLowerCase()}` : ''}.`, 'ok', 4500);
    },
  });
  const f = sh.el.querySelector('form');
  f.elements.patientId.addEventListener('change', () => {
    const p = f.elements.patientId.value;
    const sel = f.elements.chargeId;
    sel.innerHTML = (p ? chargeOpts(p) : [['', 'Pagamento avulso (sem cobrança)']]).map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    if (p) { const g = suggest(p, sel.value); f.elements.amount.value = centsToInput(g.amount); f.elements.method.value = g.method; f.elements.periodLabel.value = g.periodLabel; }
  });
  f.elements.chargeId.addEventListener('change', () => {
    const p = f.elements.patientId.value; if (!p || pay) return;
    const g = suggest(p, f.elements.chargeId.value); f.elements.amount.value = centsToInput(g.amount); f.elements.periodLabel.value = g.periodLabel;
  });
}

on('pay-new', (ds) => openPaymentForm({ pid: ds.pid || (ctx.route.name === 'paciente' ? ctx.route.id : ''), chargeId: ds.charge || '' }));
on('pay-edit', (ds) => { const p = S().get('payments', ds.id); if (p) openPaymentForm({ pay: p }); });
on('pay-del', async (ds) => {
  const p = S().get('payments', ds.id);
  const reason = await askText('Excluir pagamento', `Excluir o recebimento de ${fmtBRL(p.amount)} de ${pname(p.patientId)}? Informe o motivo (fica registrado no histórico).`, { ok: 'Excluir' });
  if (!reason) return;
  await S().softDelete('payments', p.id, reason);
  toast('Pagamento excluído. O registro continua no histórico.');
});

const EXP_FIELDS = () => [
  { k: 'description', label: 'Descrição', req: true, full: true },
  money('amount', 'Valor'),
  { k: 'date', label: 'Data', type: 'date', req: true, def: ymd() },
  { k: 'category', label: 'Categoria', type: 'select', options: opts(EXP_CATS) },
  { k: 'kind', label: 'Tipo', type: 'select', options: [['profissional', 'Profissional'], ['pessoal', 'Pessoal']] },
  { k: 'patientId', label: 'Paciente relacionado (se houver)', type: 'select', options: [['', 'Nenhum'], ...S().activePatients().map((p) => [p.id, p.name])] },
  { k: 'notes', label: 'Observações', type: 'textarea', full: true, rows: 2 },
];

function openExpense(e) {
  openForm({
    title: e ? 'Corrigir despesa' : 'Nova despesa', fields: EXP_FIELDS(), values: e ? { ...e, amount: centsToInput(e.amount) } : {},
    onSave: async (v) => {
      const amount = parseBRL(v.amount);
      if (!amount) throw new Error('Informe o valor da despesa.');
      let reason = '';
      if (e) { reason = await askText('Motivo da correção', 'Por que está corrigindo esta despesa?'); if (!reason) throw new Error('Informe o motivo da correção.'); }
      await S().saveTracked('expenses', { ...(e || {}), ...v, amount }, `despesa ${fmtBRL(amount)}`, reason);
      toast(e ? 'Despesa corrigida.' : 'Despesa registrada.', 'ok');
    },
  });
}
on('exp-new', () => openExpense());
on('exp-edit', (ds) => openExpense(S().get('expenses', ds.id)));
on('exp-del', async (ds) => {
  const e = S().get('expenses', ds.id);
  const reason = await askText('Excluir despesa', 'Motivo da exclusão (fica registrado)', { ok: 'Excluir' });
  if (!reason) return;
  await S().softDelete('expenses', e.id, reason);
  toast('Despesa excluída.');
});

// ---------------- seção Financeiro no perfil do paciente ----------------
export function patientFinanceTab(p) {
  const s = S();
  const f = patientFinance(s, p.id);
  return `<div class="quick-row"><button class="btn primary lg" data-act="pay-new" data-pid="${esc(p.id)}">${icon('check')} Registrar pagamento</button>
    ${f.billing?.amount ? `<button class="btn ghost lg" data-act="charge-propose" data-id="${esc(p.id)}">${icon('plus')} Gerar próxima cobrança</button>` : ''}</div>
  <section class="kpis three"><div class="kpi good"><span>Total recebido</span><b>${fmtBRL(f.received)}</b></div>
    <div class="kpi ${f.open.some((c) => c.status === 'atrasado') ? 'bad' : ''}"><span>Total pendente</span><b>${fmtBRL(f.pending)}</b></div>
    <div class="kpi"><span>Próximo vencimento</span><b>${f.nextDue ? fmtDate(f.nextDue.dueDate) : '—'}</b>${f.nextDue ? `<small>${fmtBRL(f.nextDue.balance)}</small>` : ''}</div></section>
  <section class="card"><h2>${icon('heart')} Valor combinado</h2><ul class="fin-list">${billingCard(p)}</ul></section>
  ${f.open.length ? `<section class="card"><h2>${icon('calendar')} Cobranças em aberto</h2>${chargeRows(f.open)}</section>` : ''}
  <section class="card"><h2>${icon('history')} Histórico de pagamentos</h2>
    ${f.payments.length ? `<ul class="fin-list">${f.payments.map((x) => `<li><div class="fin-main"><strong>${fmtBRL(x.amount)}</strong><span>${fmtDate(x.date)} · ${esc(METHODS[x.method] || '')}${x.periodLabel ? ` · ${esc(x.periodLabel)}` : ''}</span></div><div class="fin-acts"><button class="btn ghost" data-act="pay-edit" data-id="${esc(x.id)}">${icon('edit')} Corrigir</button></div></li>`).join('')}</ul>` : '<p class="muted">Nenhum pagamento registrado.</p>'}</section>`;
}
