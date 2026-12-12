// Regras financeiras. Valores sempre em centavos. Pendente nunca conta como recebido.
import { ymd, addDays, monthOf, parseYmd } from '../core/util.js';

export const CHARGE_TYPES = {
  hora: 'Por hora', diaria: 'Por diária', semana: 'Por semana', quinzena: 'Por quinzena',
  mes: 'Por mês', atendimento: 'Por atendimento', personalizado: 'Valor personalizado',
};
export const PAY_FREQ = { semanal: 'Semanal', quinzenal: 'Quinzenal', mensal: 'Mensal', atendimento: 'A cada atendimento' };
export const METHODS = { pix: 'PIX', dinheiro: 'Dinheiro', transferencia: 'Transferência bancária', cartao: 'Cartão', outros: 'Outros' };
export const EXP_CATS = { transporte: 'Transporte', alimentacao: 'Alimentação no trabalho', materiais: 'Materiais de cuidado', equipamentos: 'Equipamentos', cursos: 'Cursos', outras: 'Outras despesas' };
export const CHARGE_STATUS = { pendente: 'Pendente', pago: 'Pago', parcial: 'Parcialmente pago', atrasado: 'Atrasado' };

const live = (arr) => arr.filter((d) => !d.deleted);
const sum = (arr, f = (x) => x.amount) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);

/** Usa quantidade por semana para hora/diária/atendimento. */
export function estimate(b) {
  if (!b || !b.amount) return { weekly: 0, monthly: 0 };
  const a = Number(b.amount) || 0, q = Number(b.qtyPerWeek) || 0;
  let weekly;
  switch (b.chargeType) {
    case 'hora': case 'diaria': case 'atendimento': weekly = a * q; break;
    case 'semana': weekly = a; break;
    case 'quinzena': weekly = a / 2; break;
    case 'mes': return { weekly: Math.round(a / 4), monthly: a };
    default: weekly = b.payFreq === 'mensal' ? a / 4 : b.payFreq === 'quinzenal' ? a / 2 : a;
  }
  return { weekly: Math.round(weekly), monthly: Math.round(weekly * 4) };
}

export function paidFor(store, chargeId) {
  return sum(live(store.all('payments')).filter((p) => p.chargeId === chargeId));
}

export function chargeState(store, c, today = ymd()) {
  const paid = paidFor(store, c.id);
  const balance = Math.max(0, (Number(c.amount) || 0) - paid);
  let status = 'pendente';
  if (balance === 0) status = 'pago';
  else if (c.dueDate && c.dueDate < today) status = 'atrasado';
  else if (paid > 0) status = 'parcial';
  return { paid, balance, status, partial: paid > 0 && balance > 0 };
}

export const openCharges = (store, pid) => live(store.all('charges'))
  .filter((c) => !pid || c.patientId === pid)
  .map((c) => ({ ...c, ...chargeState(store, c) }))
  .filter((c) => c.balance > 0)
  .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));

export function summary(store, today = ymd()) {
  const m = monthOf(today);
  const endMonth = addDays(`${m}-01`, 40).slice(0, 7) + '-01';
  const lastDay = addDays(endMonth, -1);
  const pays = live(store.all('payments'));
  const received = sum(pays.filter((p) => monthOf(p.date) === m));
  const open = openCharges(store);
  const overdue = sum(open.filter((c) => c.dueDate < today), (c) => c.balance);
  const toReceive = sum(open.filter((c) => !(c.dueDate < today)), (c) => c.balance);
  const dueThisMonth = sum(open.filter((c) => c.dueDate <= lastDay), (c) => c.balance);
  const exps = live(store.all('expenses'));
  const expMonth = exps.filter((e) => monthOf(e.date) === m);
  const expTotal = sum(expMonth);
  return {
    month: m, received, toReceive, overdue,
    forecast: received + dueThisMonth,
    expenses: expTotal,
    expensesProf: sum(expMonth.filter((e) => e.kind !== 'pessoal')),
    expensesPessoal: sum(expMonth.filter((e) => e.kind === 'pessoal')),
    net: received - expTotal,
    pendingCount: open.length,
  };
}

export function patientFinance(store, pid) {
  const b = store.get('billing', pid);
  const pays = live(store.byPatient('payments', pid)).sort((a, b2) => b2.date.localeCompare(a.date));
  const open = openCharges(store, pid);
  return {
    billing: b, est: estimate(b), payments: pays,
    received: sum(pays), pending: sum(open, (c) => c.balance),
    nextDue: open[0] || null, open,
  };
}

/** Propõe a próxima cobrança a partir do combinado (a cuidadora confirma antes de salvar). */
export function proposeCharge(store, pid, today = ymd()) {
  const b = store.get('billing', pid);
  if (!b?.amount) return null;
  const last = live(store.byPatient('charges', pid)).sort((a, c) => (c.periodTo || '').localeCompare(a.periodTo || ''))[0];
  const from = last?.periodTo && last.periodTo >= addDays(today, -60) ? addDays(last.periodTo, 1) : today;
  const est = estimate(b);
  let to, amount;
  switch (b.payFreq) {
    case 'semanal': to = addDays(from, 6); amount = est.weekly; break;
    case 'quinzenal': to = addDays(from, 14); amount = est.weekly * 2; break;
    case 'atendimento': to = from; amount = b.amount; break;
    default: {
      const d = parseYmd(from); d.setMonth(d.getMonth() + 1); d.setDate(d.getDate() - 1);
      to = ymd(d); amount = est.monthly;
    }
  }
  let due = to;
  if (b.payFreq === 'mensal' && b.dueDay) {
    // dia de vencimento combinado mais próximo do fim do período
    const day = Math.min(Number(b.dueDay), 28);
    const a = parseYmd(to); a.setDate(day);
    const c = parseYmd(to); c.setDate(1); c.setMonth(c.getMonth() + 1); c.setDate(day);
    const end = parseYmd(to);
    due = ymd(Math.abs(a - end) <= Math.abs(c - end) && ymd(a) >= from ? a : c);
  }
  return { patientId: pid, periodFrom: from, periodTo: to, amount, dueDate: due, description: `${PAY_FREQ[b.payFreq] || 'Cobrança'} ${from.split('-').reverse().join('/')} a ${to.split('-').reverse().join('/')}` };
}

/** Evita cobrança duplicada: mesmo paciente com período sobreposto. */
export function overlapping(store, c) {
  return live(store.byPatient('charges', c.patientId)).find((x) => x.id !== c.id && x.periodFrom && c.periodFrom && x.periodFrom <= c.periodTo && c.periodFrom <= x.periodTo) || null;
}

export function periodReport(store, from, to) {
  const pays = live(store.all('payments')).filter((p) => p.date >= from && p.date <= to);
  const year = to.slice(0, 4);
  const byPatient = {};
  for (const p of pays) byPatient[p.patientId] = (byPatient[p.patientId] || 0) + p.amount;
  const exps = live(store.all('expenses')).filter((e) => e.date >= from && e.date <= to);
  const received = sum(pays);
  const expenses = sum(exps);
  return {
    from, to, byPatient, received,
    yearReceived: sum(live(store.all('payments')).filter((p) => p.date.slice(0, 4) === year)),
    pending: sum(openCharges(store), (c) => c.balance),
    openList: openCharges(store),
    expenses, expProf: sum(exps.filter((e) => e.kind !== 'pessoal')), expPessoal: sum(exps.filter((e) => e.kind === 'pessoal')),
    expByCat: exps.reduce((o, e) => ((o[e.category] = (o[e.category] || 0) + e.amount), o), {}),
    net: received - expenses, payments: pays, expensesList: exps,
  };
}
