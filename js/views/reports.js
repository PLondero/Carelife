// Relatórios diários: lista com filtros, editor com sinais vitais, versões, PDF e compartilhamento.
import { ctx, on } from '../core/ctx.js';
import { esc, ymd, addDays, fmtDate, fmtDateLong, hm, fmtDateTime, norm, debounce, uid } from '../core/util.js';
import { icon } from '../ui/icons.js';
import { sheet, toast, empty, copyText, friendlyError, confirmBox } from '../ui/kit.js';
import { REPORT_FIELDS, VITALS, vitalText, dailySummary, reportText } from '../domain/records.js';
import { agendaFor } from '../domain/schedule.js';
import { buildPdf } from '../domain/pdf.js';
import { addVital } from './editors.js';

const S = () => ctx.store;
const DRAFT = 'carelife-draft-';

export function renderReports() {
  const s = S();
  const f = ctx.ui.rep ||= { from: addDays(ymd(), -14), to: ymd(), pid: '' };
  const pats = s.all('patients');
  const key = `${f.from}|${f.to}|${s.all('reports').map((r) => r.updatedAt).join()}`;
  if (f.key !== key && !f.loading) {
    f.loading = true;
    s.fetchRange('reports', f.from, f.to).then((r) => { f.list = r; f.key = key; f.error = ''; })
      .catch((e) => { f.error = friendlyError(e); f.key = key; })
      .finally(() => { f.loading = false; ctx.rerender(); });
  }
  const list = (f.key === key ? f.list || [] : []).filter((r) => !f.pid || r.patientId === f.pid).sort((a, b) => b.date.localeCompare(a.date));
  const today = ymd();
  const active = s.activePatients();
  const todayRows = active.map((p) => ({ p, r: s.get('reports', s.logId(p.id, today)) }));

  return `<header class="page-head"><div><h1>Relatórios</h1></div><button class="btn primary" data-act="report-new">${icon('plus')} <span>Novo relatório</span></button></header>
  ${active.length ? `<section class="card"><h2>Relatórios de hoje</h2><ul class="today-reports">${todayRows.map(({ p, r }) => `<li><span class="item-text"><strong>${esc(p.name)}</strong><small>${r ? `Salvo às ${hm(new Date(r.updatedAt))} · versão ${r.version}` : 'Ainda não preenchido'}</small></span>
    <button class="btn ${r ? 'ghost' : 'primary'} sm" data-act="report-edit" data-pid="${esc(p.id)}" data-date="${today}">${r ? `${icon('edit')} Continuar` : `${icon('report')} Preencher`}</button></li>`).join('')}</ul></section>` : ''}
  <section class="card"><div class="card-head"><h2>${icon('history')} Histórico de relatórios</h2>${list.length ? `<button class="btn ghost sm" data-act="reports-pdf">${icon('download')} PDF do período</button>` : ''}</div>
    <div class="filters"><label class="field"><span>Paciente</span><select data-change="rep-pid"><option value="">Todos</option>${pats.map((p) => `<option value="${esc(p.id)}" ${f.pid === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <label class="field"><span>De</span><input type="date" value="${f.from}" data-change="rep-from"></label>
    <label class="field"><span>Até</span><input type="date" value="${f.to}" data-change="rep-to"></label></div>
    ${f.error ? `<p class="err">${esc(f.error)}</p>` : ''}
    ${f.key !== key ? '<p class="muted">Carregando…</p>' : list.length ? `<ul class="rows">${list.map((r) => `<li><button class="row-main" data-act="report-view" data-id="${esc(r.id)}"><span class="appt-date"><b>${esc(fmtDate(r.date, { day: '2-digit' }))}</b><small>${esc(fmtDate(r.date, { month: 'short' }).replace('.', ''))}</small></span>
      <span class="item-text"><strong>${esc(s.get('patients', r.patientId)?.name || 'Paciente excluído')}</strong><small>${esc((r.general || r.text || 'Sem texto').slice(0, 110))}</small><small>Versão ${r.version}${r.history?.length ? ' · editado' : ''} · ${esc(fmtDateTime(r.updatedAt))}</small></span>${icon('next')}</button></li>`).join('')}</ul>`
      : empty('report', 'Nenhum relatório no período', 'Ajuste os filtros ou preencha o relatório de hoje.')}
  </section>`;
}

on('rep-pid', (ds, el) => { ctx.ui.rep.pid = el.value; ctx.rerender(); });
on('rep-from', (ds, el) => { ctx.ui.rep.from = el.value; ctx.rerender(); });
on('rep-to', (ds, el) => { ctx.ui.rep.to = el.value; ctx.rerender(); });

on('report-new', () => {
  const pats = S().activePatients();
  if (!pats.length) { toast('Cadastre um paciente primeiro.', 'error'); return; }
  const sh = sheet({
    title: 'Novo relatório', cls: 'small',
    body: `<form class="form grid"><label class="field full"><span>Paciente</span><select name="pid">${pats.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
      <label class="field full"><span>Data</span><input type="date" name="date" value="${ymd()}" max="${ymd()}"></label></form>`,
    foot: '<button class="btn ghost" data-close>Cancelar</button><button class="btn primary" data-go>Abrir relatório</button>',
  });
  sh.el.querySelector('[data-go]').addEventListener('click', () => {
    const f = sh.el.querySelector('form');
    sh.close();
    openEditor(f.elements.pid.value, f.elements.date.value || ymd());
  });
});

on('report-edit', (ds) => openEditor(ds.pid, ds.date));

// ---------------- editor ----------------
function vitalsHtml(pid, date) {
  const v = [...(S().log(pid, date)?.vitals || [])].sort((a, b) => a.at.localeCompare(b.at));
  return v.length ? `<ul class="vitals">${v.map((x) => `<li><b>${esc(hm(new Date(x.at)))}</b><span>${esc(VITALS[x.type]?.label)}</span><strong>${esc(vitalText(x))}</strong>${x.notes ? `<small>${esc(x.notes)}</small>` : ''}<button type="button" class="icon-btn" data-vdel="${esc(x.id)}" aria-label="Excluir registro">${icon('trash')}</button></li>`).join('')}</ul>` : '<p class="muted">Nenhum sinal vital registrado neste dia.</p>';
}

function fromRecords(pid, date) {
  const items = agendaFor(S(), date, { patientId: pid });
  const at = (r) => (r?.at ? hm(new Date(r.at)) : '');
  const meds = items.filter((i) => i.kind === 'med' && i.rec).map((i) => `${i.title} ${i.sub ? `(${i.sub}) ` : ''}— ${i.status === 'done' ? `administrado às ${at(i.rec)}` : `não administrado (${i.rec.reason || 'sem motivo'})`}`);
  const acts = items.filter((i) => i.kind === 'routine' && i.rec).map((i) => `${i.title} — ${i.status === 'done' ? `realizado às ${at(i.rec)}` : `não realizado (${i.rec.reason || 'sem motivo'})`}`);
  return { medsNote: meds.join('\n'), activities: acts.join('\n') };
}

export function openEditor(pid, date) {
  const s = S();
  const p = s.get('patients', pid);
  if (!p) return;
  const id = s.logId(pid, date);
  const rep = s.get('reports', id);
  try { localStorage.removeItem(DRAFT + id); } catch {} // rascunhos locais antigos (sem cifra) são descartados
  const v = rep || {};
  const editSession = uid();
  const ta = (k, label, rows = 2, ph = '') => `<label class="field full"><span>${esc(label)}</span><textarea name="${k}" rows="${rows}" placeholder="${esc(ph)}">${esc(v[k] || '')}</textarea></label>`;
  const sh = sheet({
    title: `Relatório · ${p.name.split(' ')[0]}`, cls: 'full',
    body: `<p class="muted">${esc(fmtDateLong(date))}${rep ? ` · versão ${rep.version}, salva ${esc(fmtDateTime(rep.updatedAt))}` : ''}</p>
    <form class="form grid report-form" novalidate>
      <label class="field"><span>Início do acompanhamento</span><input type="time" name="start" value="${esc(v.start || '')}"></label>
      <label class="field"><span>Encerramento</span><input type="time" name="end" value="${esc(v.end || '')}"></label>
      <div class="full row-btns"><button type="button" class="btn ghost sm" data-fill>${icon('sparkle')} Preencher medicamentos e atividades a partir dos registros</button></div>
      ${REPORT_FIELDS.map(([k, l]) => ta(k, l, k === 'general' || k === 'changes' || k === 'occurrences' ? 3 : 2)).join('')}
      <div class="full vitals-box"><div class="card-head"><h3>${icon('pulse')} Sinais vitais do dia</h3><button type="button" class="btn ghost sm" data-vadd>${icon('plus')} Registrar</button></div><div data-vitals>${vitalsHtml(pid, date)}</div></div>
      ${ta('text', 'Relato livre do dia', 9, 'Descreva com suas palavras como foi o dia do paciente.')}
      <div class="full summary-box"><div class="card-head"><h3>${icon('list')} Resumo automático dos registros</h3><button type="button" class="btn ghost sm" data-sum>Gerar resumo</button></div>
      <p class="hint">Organiza apenas o que foi registrado no dia (doses, atividades, sinais vitais, compromissos e anotações). Não interpreta nem acrescenta informações.</p>
      <textarea name="summary" rows="${v.summary ? 8 : 2}" placeholder="Toque em Gerar resumo">${esc(v.summary || '')}</textarea></div>
    </form>`,
    foot: `${rep ? '<button class="btn ghost" data-view>Ver / exportar</button>' : ''}<span class="autosave grow" data-as role="status">Salvamento automático ligado</span><button class="btn ghost" data-close>Fechar</button><button class="btn primary" data-save>Salvar relatório</button>`,
  });
  const form = sh.el.querySelector('form');
  const read = () => {
    const o = { start: form.elements.start.value, end: form.elements.end.value, text: form.elements.text.value.trim(), summary: form.elements.summary.value.trim() };
    for (const [k] of REPORT_FIELDS) o[k] = form.elements[k].value.trim();
    return o;
  };
  // Salvamento automático no banco (cifrado). Na mesma edição, atualiza a mesma versão.
  const asEl = sh.el.querySelector('[data-as]');
  let dirty = false, saving = Promise.resolve();
  const autosave = () => {
    if (!dirty) return saving;
    const data = read();
    if (!Object.values(data).some(Boolean)) return saving;
    dirty = false;
    asEl.textContent = 'Salvando…';
    saving = saving.then(() => s.saveReport({ id, ...data, patientId: pid, date }, { session: editSession }))
      .then(() => { asEl.textContent = `✓ Salvo automaticamente às ${hm(new Date())}`; asEl.classList.add('ok'); })
      .catch((x) => { dirty = true; asEl.textContent = 'Não foi possível salvar agora. Tentaremos de novo.'; asEl.classList.remove('ok'); console.warn(x); });
    return saving;
  };
  const saveDraft = debounce(autosave, 2500);
  form.addEventListener('input', () => { dirty = true; asEl.textContent = 'Alterações ainda não salvas…'; asEl.classList.remove('ok'); saveDraft(); });
  const refreshVitals = () => { sh.el.querySelector('[data-vitals]').innerHTML = vitalsHtml(pid, date); };
  const off = s.on(refreshVitals);
  const obs = new MutationObserver(() => { if (!sh.el.isConnected) { off(); obs.disconnect(); autosave(); } });
  obs.observe(document.getElementById('layer'), { childList: true });

  sh.el.querySelector('[data-fill]').addEventListener('click', () => {
    const r = fromRecords(pid, date);
    if (!r.medsNote && !r.activities) { toast('Não há administrações ou atividades registradas neste dia.'); return; }
    for (const k of ['medsNote', 'activities']) if (r[k]) form.elements[k].value = form.elements[k].value ? `${form.elements[k].value}\n${r[k]}` : r[k];
    dirty = true; saveDraft();
  });
  sh.el.querySelector('[data-sum]').addEventListener('click', () => {
    const tmp = { ...read(), patientId: pid, date };
    // o resumo considera as anotações atuais do formulário, mesmo antes de salvar
    const orig = s.get('reports', id);
    s.c.reports.set(id, { ...(orig || {}), ...tmp, id });
    const text = dailySummary(s, pid, date);
    if (orig) s.c.reports.set(id, orig); else s.c.reports.delete(id);
    form.elements.summary.value = text;
    form.elements.summary.rows = 10;
    dirty = true; saveDraft();
  });
  sh.el.querySelector('[data-vadd]').addEventListener('click', () => addVitalFor(pid, date));
  sh.el.querySelector('[data-vitals]').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-vdel]');
    if (b && await confirmBox('Excluir este registro de sinal vital?', { danger: true, ok: 'Excluir' })) await s.removeVital(pid, date, b.dataset.vdel);
  });
  sh.el.querySelector('[data-view]')?.addEventListener('click', () => viewReport(id));
  sh.el.querySelector('[data-save]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const data = read();
    if (!Object.values(data).some(Boolean)) { toast('Preencha ao menos um campo do relatório.', 'error'); return; }
    btn.disabled = true; btn.textContent = 'Salvando…';
    try {
      dirty = false;
      await saving;
      await s.saveReport({ id, ...data, patientId: pid, date }, { session: editSession });
      toast('Relatório salvo.', 'ok');
      sh.close();
    } catch (x) { toast(friendlyError(x), 'error'); btn.disabled = false; btn.textContent = 'Salvar relatório'; }
  });
}

function addVitalFor(pid, date) {
  addVital(pid);
  // ajusta a data do formulário de sinal vital para o dia do relatório
  requestAnimationFrame(() => {
    const f = [...document.querySelectorAll('#layer form')].pop();
    if (f?.elements.date && date !== ymd()) f.elements.date.value = date;
  });
}

// ---------------- visualização, versões, PDF e compartilhamento ----------------
export function viewReport(id, versionIdx = null) {
  const s = S();
  const cur = s.get('reports', id) || (ctx.ui.rep?.list || []).find((r) => r.id === id);
  if (!cur) { toast('Relatório não encontrado.', 'error'); return; }
  const rep = versionIdx == null ? cur : { ...cur.history[versionIdx].snapshot, patientId: cur.patientId, date: cur.date };
  const p = s.get('patients', rep.patientId);
  const text = reportText(s, rep);
  const versions = cur.history || [];
  const sh = sheet({
    title: versionIdx == null ? 'Relatório diário' : `Versão ${rep.version} (anterior)`, cls: 'wide',
    body: `<pre class="report-text">${esc(text)}</pre>
      ${versions.length ? `<details class="versions"><summary>${icon('history')} Histórico de alterações (${versions.length})</summary><ul>${versions.map((h, i) => `<li><button class="btn ghost sm" data-ver="${i}">Versão ${h.version} · ${esc(fmtDateTime(h.at))}${h.byName ? ` · ${esc(h.byName)}` : ''}</button></li>`).reverse().join('')}</ul><p class="hint">Versão atual: ${cur.version}, salva ${esc(fmtDateTime(cur.updatedAt))}.</p></details>` : ''}`,
    foot: `<button class="btn ghost" data-copy>${icon('copy')} Copiar texto</button><button class="btn ghost" data-pdf>${icon('download')} Baixar PDF</button>${versionIdx == null && s.get('patients', cur.patientId) ? '<button class="btn primary" data-edit>Editar</button>' : ''}`,
  });
  sh.el.querySelectorAll('[data-ver]').forEach((b) => b.addEventListener('click', () => viewReport(id, Number(b.dataset.ver))));
  sh.el.querySelector('[data-copy]').addEventListener('click', () => copyText(text));
  sh.el.querySelector('[data-pdf]').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const blob = await buildPdf(`Relatório diário - ${p?.name || ''} - ${fmtDate(rep.date)}`, text.split('\n').slice(2).join('\n'));
      await s.saveFile(`relatorio-${norm(p?.name || 'paciente').replace(/[^a-z0-9]+/g, '-')}-${rep.date}.pdf`, blob);
      s.audit('exportou', 'reports', id, rep.patientId, `PDF ${rep.date}`);
    } catch (x) { if (x?.code !== 'declined') toast(friendlyError(x), 'error'); }
    b.disabled = false;
  });
  sh.el.querySelector('[data-edit]')?.addEventListener('click', () => { sh.close(); openEditor(cur.patientId, cur.date); });
}

on('report-view', (ds) => viewReport(ds.id));

/** PDF de vários relatórios (período filtrado) para enviar a familiares. */
on('reports-pdf', async () => {
  const f = ctx.ui.rep;
  const list = (f?.list || []).filter((r) => !f.pid || r.patientId === f.pid).sort((a, b) => a.date.localeCompare(b.date));
  if (!list.length) { toast('Nenhum relatório no filtro atual.'); return; }
  try {
    const body = list.map((r) => reportText(S(), r)).join('\n\n--------------------------------\n\n');
    const blob = await buildPdf(`Relatórios de ${fmtDate(f.from)} a ${fmtDate(f.to)}`, body);
    await S().saveFile(`relatorios-${f.from}-a-${f.to}.pdf`, blob);
  } catch (x) { if (x?.code !== 'declined') toast(friendlyError(x), 'error'); }
});
