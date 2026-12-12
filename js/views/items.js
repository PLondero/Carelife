// Linha de agenda reutilizável (painel, agenda, perfil) e registro de realização.
import { ctx, on } from '../core/ctx.js';
import { esc, hm, fmtDate } from '../core/util.js';
import { icon } from '../ui/icons.js';
import { sheet, askText, toast, friendlyError } from '../ui/kit.js';
import { STATUS, medStatusLabel, APPT_KINDS } from '../domain/schedule.js';

const S = () => ctx.store;
const KIND_ICON = { med: 'pill', routine: 'list', appt: 'steth' };

export function itemRow(it, { showPatient = true } = {}) {
  const st = STATUS[it.status];
  const label = it.kind === 'med' ? medStatusLabel(it.status) : st.label;
  const rec = it.rec;
  const when = rec?.at ? (it.status === 'done' ? ` às ${hm(new Date(rec.at))}` : ` · registrado às ${hm(new Date(rec.recordedAt || rec.at))}`) : '';
  const ds = `data-key="${esc(it.key)}" data-pid="${esc(it.patientId)}" data-date="${esc(it.date)}" data-time="${esc(it.time)}"`;
  const closed = it.status === 'done' || it.status === 'missed';
  const isMed = it.kind === 'med';
  return `<li class="item ${st.cls} k-${it.kind}">
    <button class="item-main" data-act="occ-open" ${ds}>
      <span class="item-time">${esc(it.time || '—')}</span>
      <span class="item-ic">${icon(KIND_ICON[it.kind])}</span>
      <span class="item-text"><strong>${showPatient ? `${esc(it.patient.name.split(' ')[0])}: ` : ''}${esc(it.title)}</strong>
        <small>${esc(it.sub || (isMed ? 'Medicamento' : it.kind === 'appt' ? 'Compromisso' : 'Rotina'))}</small>
        <span class="badge ${st.cls}">${esc(label)}${esc(when)}</span>${rec?.reason ? `<small class="reason">Motivo: ${esc(rec.reason)}</small>` : ''}</span>
    </button>
    ${closed ? '' : `<span class="item-acts">
      <button class="act-btn ok" data-act="occ-done" ${ds} aria-label="${isMed ? 'Administrado' : 'Realizado'}: ${esc(it.title)}">${icon('check')}<span>${isMed ? 'Dei' : 'Feito'}</span></button>
      <button class="act-btn no" data-act="occ-missed" ${ds} aria-label="${isMed ? 'Não administrado' : 'Não realizado'}: ${esc(it.title)}">${icon('x')}<span>Não ${isMed ? 'dei' : 'feito'}</span></button></span>`}
  </li>`;
}

function parseKey(ds) {
  const [kind, id] = ds.key.split(':');
  return { kind, id };
}

async function record(ds, status, extra = {}) {
  const { kind, id } = parseKey(ds);
  try {
    if (kind === 'ap') {
      const a = S().get('appts', id);
      await S().save('appts', { ...a, status, doneNote: extra.notes || extra.reason || a.doneNote || '' }, `${APPT_KINDS[a.kind]} ${status === 'done' ? 'realizado' : 'não realizado'}`);
    } else {
      const ref = kind === 'med' ? S().get('meds', id) : S().get('routines', id);
      await S().setOccurrence(ds.pid, ds.date, ds.key, { status, kind: kind === 'med' ? 'med' : 'routine', refId: id, time: ds.time, title: ref?.name || ref?.title || '', dose: ref ? [ref.dosage, ref.qty].filter(Boolean).join(' ') : '', ...extra });
    }
    toast(status === 'done' ? (kind === 'med' ? 'Administração registrada.' : 'Marcado como concluído.') : 'Registrado como não realizado.', 'ok');
  } catch (e) { toast(friendlyError(e), 'error'); }
}

on('occ-done', (ds) => record(ds, 'done'));

on('occ-missed', async (ds) => {
  const isMed = ds.key.startsWith('med:');
  const reason = await askText(isMed ? 'Medicamento não administrado' : 'Atividade não realizada', 'Motivo (obrigatório)', { placeholder: isMed ? 'Ex.: paciente recusou, vômito, em jejum para exame…' : 'Ex.: paciente indisposto' });
  if (reason) record(ds, 'missed', { reason });
});

on('occ-open', (ds) => {
  const { kind, id } = parseKey(ds);
  const isMed = kind === 'med';
  const ref = kind === 'med' ? S().get('meds', id) : kind === 'rt' ? S().get('routines', id) : S().get('appts', id);
  if (!ref) return;
  const p = S().get('patients', ds.pid);
  const rec = kind === 'ap' ? null : S().log(ds.pid, ds.date)?.items?.[ds.key];
  const photo = ref.photoId ? `<img class="med-photo" src="${esc(S().fileUrl(ref.photoId))}" alt="Foto de ${esc(ref.name)}">` : '';
  const info = isMed
    ? `<dl class="dl">${[['Dosagem', ref.dosage], ['Quantidade', ref.qty], ['Forma', ref.route], ['Instruções', ref.instructions], ['Observações', ref.notes]].filter((x) => x[1]).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
    : kind === 'rt'
      ? (ref.description ? `<p>${esc(ref.description)}</p>` : '')
      : `<dl class="dl">${[['Tipo', APPT_KINDS[ref.kind]], ['Local', ref.place], ['Profissional', ref.professional], ['Observações', ref.notes]].filter((x) => x[1]).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  const recHtml = rec
    ? `<div class="rec-box ${rec.status === 'done' ? 'st-done' : 'st-missed'}"><strong>${rec.status === 'done' ? (isMed ? 'Administrado' : 'Realizado') : (isMed ? 'Não administrado' : 'Não realizado')}</strong> em ${fmtDate(ds.date)} às ${hm(new Date(rec.at))}${rec.byName ? ` · por ${esc(rec.byName)}` : ''}${rec.reason ? `<br>Motivo: ${esc(rec.reason)}` : ''}${rec.notes ? `<br>Observação: ${esc(rec.notes)}` : ''}</div>`
    : '';
  const s = sheet({
    title: ref.name || ref.title || APPT_KINDS[ref.kind],
    body: `<p class="muted">${esc(p?.name || '')} · ${fmtDate(ds.date)} · ${esc(ds.time || 'sem horário')}</p>${photo}${info}${recHtml}
      ${kind === 'ap' ? '' : `<form class="form grid" id="occ-form"><label class="field"><span>Horário real</span><input type="time" name="real" value="${hm()}"></label>
      <label class="field full"><span>Observação</span><textarea name="notes" rows="2">${esc(rec?.notes || '')}</textarea></label></form>`}`,
    foot: kind === 'ap'
      ? `<button class="btn ghost" data-close>Fechar</button><button class="btn danger-ghost" data-r="missed">Não realizado</button><button class="btn ok" data-r="done">Realizado</button>`
      : `${rec ? '<button class="btn ghost" data-r="undo">Desfazer registro</button>' : ''}<span class="grow"></span><button class="btn danger-ghost" data-r="missed">${isMed ? 'Não administrado' : 'Não realizado'}</button><button class="btn ok" data-r="done">${isMed ? 'Administrado' : 'Concluído'}</button>`,
  });
  s.el.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', async () => {
    const r = b.dataset.r;
    const f = s.el.querySelector('#occ-form');
    const notes = f?.elements.notes.value.trim() || '';
    if (r === 'undo') { await S().clearOccurrence(ds.pid, ds.date, ds.key); toast('Registro desfeito.'); s.close(); return; }
    let at;
    if (f?.elements.real.value) at = new Date(`${ds.date}T${f.elements.real.value}:00`).toISOString();
    if (r === 'missed') {
      const reason = await askText('Informe o motivo', 'Motivo (obrigatório)', { value: rec?.reason || '' });
      if (!reason) return;
      await record(ds, 'missed', { reason, notes, at });
    } else await record(ds, 'done', { notes, at });
    s.close();
  }));
});
