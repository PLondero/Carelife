// Pacientes: lista com busca e perfil completo em abas.
import { ctx, on } from '../core/ctx.js';
import { esc, ageFrom, initials, norm, fmtDate, ymd, addDays, telHref, hm, fmtDateTime } from '../core/util.js';
import { icon } from '../ui/icons.js';
import { empty, confirmBox, sheet, toast, friendlyError } from '../ui/kit.js';
import { agendaFor, freqLabel, APPT_KINDS } from '../domain/schedule.js';
import { VITALS, vitalText } from '../domain/records.js';
import { itemRow } from './items.js';
import { apptList } from './agenda.js';
import { patientFinanceTab } from './finance.js';
import { editPatient, editDoctor, editContact, editCare, editRoutine, editMed, addAttachment, addVital, ATT_LABEL } from './editors.js';

const S = () => ctx.store;

export const avatar = (p, cls = '') => p.photoId
  ? `<img class="avatar ${cls}" src="${esc(S().fileUrl(p.photoId))}" alt="">`
  : `<span class="avatar ${cls}" aria-hidden="true">${esc(initials(p.name))}</span>`;

const phoneLink = (n, label = '') => n ? `<a class="tel" href="${esc(telHref(n))}">${icon('phone')}<span>${label ? esc(label) + ' · ' : ''}${esc(n)}</span></a>` : '';

// ---------------- lista ----------------
export function renderPatients() {
  const s = S();
  const q = ctx.ui.patientQuery || '';
  const showArchived = !!ctx.ui.showArchived;
  const all = s.all('patients').filter((p) => showArchived ? p.archived : !p.archived).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const list = all.filter((p) => !q || norm(p.name).includes(norm(q)));
  const archivedCount = s.all('patients').filter((p) => p.archived).length;
  return `<header class="page-head"><div><h1>Pacientes</h1></div><button class="btn primary" data-act="patient-new">${icon('plus')} <span>Novo paciente</span></button></header>
  <div class="search">${icon('search')}<input type="search" placeholder="Pesquisar paciente pelo nome" value="${esc(q)}" data-input="patient-search" aria-label="Pesquisar paciente"></div>
  ${list.length ? `<ul class="patient-list">${list.map((p) => {
    const age = ageFrom(p.birthDate);
    const prio = s.byPatient('care', p.id).filter((c) => c.priority).length;
    const late = agendaFor(s, ymd(), { patientId: p.id }).filter((i) => i.status === 'late').length;
    return `<li><a class="patient-card" href="#paciente-${esc(p.id)}">${avatar(p)}<span class="item-text"><strong>${esc(p.name)}</strong>
      <small>${[age != null ? `${age} anos` : '', p.bloodType && p.bloodType !== 'Não sabe' ? `Tipo ${p.bloodType}` : '', p.healthPlan].filter(Boolean).map(esc).join(' · ') || 'Perfil incompleto'}</small>
      <span class="tags">${prio ? `<span class="tag care">${icon('shield')} ${prio} cuidado${prio > 1 ? 's' : ''} prioritário${prio > 1 ? 's' : ''}</span>` : ''}${late ? `<span class="tag bad">${late} atrasado${late > 1 ? 's' : ''}</span>` : ''}${p.allergies ? `<span class="tag warn">Alergias</span>` : ''}</span></span>${icon('next')}</a></li>`;
  }).join('')}</ul>` : q ? empty('search', 'Nenhum paciente encontrado', `Nada corresponde a "${q}".`) : empty('users', showArchived ? 'Nenhum paciente arquivado' : 'Nenhum paciente cadastrado', 'Cadastre os pacientes que estão sob seus cuidados.', showArchived ? '' : `<button class="btn primary lg" data-act="patient-new">${icon('plus')} Cadastrar paciente</button>`)}
  ${archivedCount || showArchived ? `<button class="btn ghost sm" data-act="toggle-archived">${showArchived ? 'Ver pacientes ativos' : `Ver arquivados (${archivedCount})`}</button>` : ''}`;
}

on('patient-search', (ds, el) => {
  ctx.ui.patientQuery = el.value;
  ctx.rerender({ keepFocus: true });
});
on('toggle-archived', () => { ctx.ui.showArchived = !ctx.ui.showArchived; ctx.rerender(); });

// ---------------- perfil ----------------
const TABS = [['resumo', 'Resumo'], ['rotina', 'Rotina'], ['medicamentos', 'Medicamentos'], ['contatos', 'Médicos e contatos'], ['agenda', 'Agenda'], ['financeiro', 'Financeiro'], ['anexos', 'Documentos'], ['historico', 'Histórico']];

export function renderPatient(id) {
  const s = S();
  const p = s.get('patients', id);
  if (!p) return empty('users', 'Paciente não encontrado', 'Ele pode ter sido excluído.', `<a class="btn primary" href="#pacientes">Voltar para pacientes</a>`);
  const tab = ctx.ui.patientTab?.[id] || 'resumo';
  const age = ageFrom(p.birthDate);
  const care = s.byPatient('care', id);
  const prio = care.filter((c) => c.priority);
  const body = { resumo: tabResumo, rotina: tabRotina, medicamentos: tabMeds, contatos: tabContatos, agenda: tabAgenda, financeiro: patientFinanceTab, anexos: tabAnexos, historico: tabHistorico }[tab](p);
  return `<a class="back" href="#pacientes">${icon('back')} Pacientes</a>
  <header class="profile-head">
    ${avatar(p, 'xl')}
    <div class="ph-text"><h1>${esc(p.name)}</h1>
      <p>${[age != null ? `${age} anos` : '', p.birthDate ? `nasc. ${fmtDate(p.birthDate)}` : '', p.bloodType && p.bloodType !== 'Não sabe' ? `Tipo ${p.bloodType}` : ''].filter(Boolean).map(esc).join(' · ')}</p>
      ${p.archived ? '<span class="tag warn">Arquivado</span>' : ''}
    </div>
    <div class="ph-acts">
      <button class="btn sos" data-act="sos" data-id="${esc(id)}">${icon('sos')} Emergência</button>
      <button class="btn ghost" data-act="report-edit" data-pid="${esc(id)}" data-date="${ymd()}">${icon('report')} Relatório de hoje</button>
      <button class="btn ghost" data-act="patient-edit" data-id="${esc(id)}">${icon('edit')} Editar</button>
    </div>
  </header>
  ${prio.length || p.allergies ? `<section class="care-alert" aria-label="Cuidados especiais prioritários"><h2>${icon('shield')} Cuidados especiais</h2><ul>
    ${p.allergies ? `<li><b>Alergias:</b> ${esc(p.allergies)}</li>` : ''}${prio.map((c) => `<li><b>${esc(c.category)}:</b> ${esc(c.text)}</li>`).join('')}</ul></section>` : ''}
  <nav class="tabs scroll" role="tablist" aria-label="Seções do perfil">${TABS.map(([k, l]) => `<button role="tab" aria-selected="${tab === k}" class="tab ${tab === k ? 'on' : ''}" data-act="ptab" data-id="${esc(id)}" data-tab="${k}">${l}</button>`).join('')}</nav>
  <div class="tab-body">${body}</div>`;
}

on('ptab', (ds) => { ctx.ui.patientTab = { ...(ctx.ui.patientTab || {}), [ds.id]: ds.tab }; ctx.rerender(); window.scrollTo({ top: 0 }); });
on('patient-edit', (ds) => editPatient(S().get('patients', ds.id)));

const row = (label, val) => (val ? `<div class="kv"><dt>${esc(label)}</dt><dd>${esc(val)}</dd></div>` : '');

function tabResumo(p) {
  const s = S();
  const care = s.byPatient('care', p.id).sort((a, b) => (b.priority ? 1 : 0) - (a.priority ? 1 : 0));
  const docs = s.byPatient('doctors', p.id).sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0));
  const today = agendaFor(s, ymd(), { patientId: p.id });
  return `<div class="two-col">
    <section class="card"><h2>${icon('user')} Informações pessoais</h2><dl class="kvs">
      ${row('Endereço', p.address)}${p.phone ? `<div class="kv"><dt>Telefone</dt><dd>${phoneLink(p.phone)}</dd></div>` : ''}
      ${row('Responsável legal', p.guardianName)}${p.guardianPhone ? `<div class="kv"><dt>Tel. do responsável</dt><dd>${phoneLink(p.guardianPhone)}</dd></div>` : ''}
      </dl>${!p.address && !p.phone && !p.guardianName ? '<p class="muted">Complete o cadastro em Editar.</p>' : ''}</section>
    <section class="card"><h2>${icon('heart')} Informações médicas</h2><dl class="kvs">
      ${row('Enfermidades', p.diseases)}${row('Alergias', p.allergies || 'Nenhuma informada')}${row('Tipo sanguíneo', p.bloodType)}
      ${row('Plano de saúde', p.healthPlan)}${row('Carteirinha', p.planNumber)}${row('Histórico médico', p.history)}${row('Observações médicas', p.medicalNotes)}</dl></section>
  </div>
  <section class="card"><div class="card-head"><h2>${icon('shield')} Cuidados especiais</h2><button class="btn ghost sm" data-act="care-new" data-id="${esc(p.id)}">${icon('plus')} Adicionar</button></div>
    ${care.length ? `<ul class="care-list">${care.map((c) => `<li class="${c.priority ? 'prio' : ''}"><button data-act="care-edit" data-id="${esc(c.id)}"><span class="item-text"><strong>${c.priority ? `${icon('star')} ` : ''}${esc(c.category)}</strong><small>${esc(c.text)}</small></span>${icon('edit')}</button></li>`).join('')}</ul>` : '<p class="muted">Cadastre orientações como risco de queda, restrições alimentares ou cuidados no banho. Marque como prioritárias as que devem aparecer em destaque.</p>'}
  </section>
  <div class="two-col">
    <section class="card"><div class="card-head"><h2>${icon('calendar')} Hoje</h2><a class="btn ghost sm" href="#agenda" data-act="agenda-for" data-id="${esc(p.id)}">Ver agenda</a></div>
      ${today.length ? `<ul class="items">${today.map((i) => itemRow(i, { showPatient: false })).join('')}</ul>` : '<p class="muted">Nada programado para hoje.</p>'}</section>
    <section class="card"><h2>${icon('steth')} Médicos</h2>
      ${docs.length ? `<ul class="mini contacts">${docs.map((d) => `<li><span><strong>${esc(d.name)}</strong>${d.primary ? ' <span class="tag">Principal</span>' : ''}<small>${esc([d.specialty, d.clinic].filter(Boolean).join(' · '))}</small></span>${phoneLink(d.phone)}</li>`).join('')}</ul>` : '<p class="muted">Nenhum médico cadastrado.</p>'}
      <button class="btn ghost sm" data-act="ptab" data-id="${esc(p.id)}" data-tab="contatos">Gerenciar médicos e contatos</button></section>
  </div>
  <section class="card danger-zone"><h2>${icon('lock')} Dados do paciente</h2>
    <p class="muted">Exporte os dados deste paciente (portabilidade, LGPD), arquive quando o acompanhamento terminar ou exclua tudo de forma definitiva.</p>
    <div class="row-btns"><button class="btn ghost" data-act="patient-export" data-id="${esc(p.id)}">${icon('download')} Exportar dados</button>
    <button class="btn ghost" data-act="patient-archive" data-id="${esc(p.id)}">${p.archived ? 'Reativar paciente' : 'Arquivar paciente'}</button>
    <button class="btn danger-ghost" data-act="patient-delete" data-id="${esc(p.id)}">${icon('trash')} Excluir definitivamente</button></div></section>`;
}

on('care-new', (ds) => editCare(ds.id));
on('care-edit', (ds) => { const c = S().get('care', ds.id); if (c) editCare(c.patientId, c); });
on('agenda-for', (ds) => { ctx.ui.agendaPatient = ds.id; ctx.ui.agendaTab = 'dia'; });

function tabRotina(p) {
  const list = S().byPatient('routines', p.id).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  return `<section class="card"><div class="card-head"><h2>Rotina do paciente</h2><button class="btn primary sm" data-act="routine-new" data-id="${esc(p.id)}">${icon('plus')} Atividade</button></div>
    ${list.length ? `<ul class="rows">${list.map((r) => `<li class="${r.active === false ? 'off' : ''}"><button class="row-main" data-act="routine-edit" data-id="${esc(r.id)}"><b class="row-time">${esc(r.time)}</b><span class="item-text"><strong>${esc(r.title)}</strong><small>${esc(freqLabel(r))}${r.endDate ? ` · até ${fmtDate(r.endDate)}` : ''}${r.description ? ` · ${esc(r.description)}` : ''}</small></span></button>
      <label class="switch" title="Ativa"><input type="checkbox" data-change="routine-toggle" data-id="${esc(r.id)}" ${r.active === false ? '' : 'checked'}><span></span><em class="sr">Ativa</em></label></li>`).join('')}</ul>`
      : empty('list', 'Rotina vazia', 'Monte a rotina com horários de higiene, refeições, caminhadas, hidratação, descanso e outras atividades.', `<button class="btn primary" data-act="routine-new" data-id="${esc(p.id)}">${icon('plus')} Adicionar atividade</button>`)}
  </section>`;
}
on('routine-new', (ds) => editRoutine(ds.id));
on('routine-edit', (ds) => { const r = S().get('routines', ds.id); if (r) editRoutine(r.patientId, r); });
on('routine-toggle', async (ds, el) => { const r = S().get('routines', ds.id); await S().save('routines', { ...r, active: el.checked }, `${r.title} ${el.checked ? 'ativada' : 'pausada'}`); });

function tabMeds(p) {
  const s = S();
  const list = s.byPatient('meds', p.id).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const today = agendaFor(s, ymd(), { patientId: p.id }).filter((i) => i.kind === 'med');
  const ended = (m) => m.endDate && m.endDate < ymd();
  return `<p class="note">${icon('info')} O CareLife apenas organiza e registra as prescrições. Não altere doses sem orientação do médico responsável.</p>
  <div class="two-col">
  <section class="card"><h2>Administração de hoje</h2>
    ${today.length ? `<div class="legend"><span class="badge st-pending">Pendente</span><span class="badge st-done">Administrado</span><span class="badge st-late">Atrasado</span><span class="badge st-missed">Não administrado</span></div><ul class="items">${today.map((i) => itemRow(i, { showPatient: false })).join('')}</ul>` : '<p class="muted">Nenhuma dose programada para hoje.</p>'}</section>
  <section class="card"><div class="card-head"><h2>Medicamentos cadastrados</h2><button class="btn primary sm" data-act="med-new" data-id="${esc(p.id)}">${icon('plus')} Medicamento</button></div>
    ${list.length ? `<ul class="rows">${list.map((m) => {
      const doc = m.doctorId ? s.get('doctors', m.doctorId) : null;
      return `<li class="${m.active === false || ended(m) ? 'off' : ''}"><button class="row-main" data-act="med-edit" data-id="${esc(m.id)}">${m.photoId ? `<img class="thumb" src="${esc(s.fileUrl(m.photoId))}" alt="">` : `<span class="thumb">${icon('pill')}</span>`}
        <span class="item-text"><strong>${esc(m.name)} <em>${esc(m.dosage || '')}</em></strong><small>${esc([m.qty, m.route].filter(Boolean).join(' · '))}</small>
        <small>${esc((m.times || []).join(', '))} · ${esc(freqLabel(m))}${m.endDate ? ` · até ${fmtDate(m.endDate)}` : ''}${ended(m) ? ' (encerrado)' : ''}</small>${doc ? `<small>Prescrito por ${esc(doc.name)}</small>` : ''}${m.instructions ? `<small class="instr">${esc(m.instructions)}</small>` : ''}</span></button>
        <label class="switch" title="Ativo"><input type="checkbox" data-change="med-toggle" data-id="${esc(m.id)}" ${m.active === false ? '' : 'checked'}><span></span><em class="sr">Ativo</em></label></li>`;
    }).join('')}</ul>` : empty('pill', 'Nenhum medicamento', 'Cadastre os medicamentos prescritos com dosagem, horários e frequência.', `<button class="btn primary" data-act="med-new" data-id="${esc(p.id)}">${icon('plus')} Cadastrar medicamento</button>`)}
  </section></div>`;
}
on('med-new', (ds) => editMed(ds.id));
on('med-edit', (ds) => { const m = S().get('meds', ds.id); if (m) editMed(m.patientId, m); });
on('med-toggle', async (ds, el) => { const m = S().get('meds', ds.id); await S().save('meds', { ...m, active: el.checked }, `${m.name} ${el.checked ? 'reativado' : 'suspenso'}`); });

function tabContatos(p) {
  const s = S();
  const docs = s.byPatient('doctors', p.id).sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0));
  const cts = s.byPatient('contacts', p.id).sort((a, b) => (b.first ? 1 : 0) - (a.first ? 1 : 0));
  return `<div class="two-col">
  <section class="card"><div class="card-head"><h2>${icon('steth')} Médicos responsáveis</h2><button class="btn primary sm" data-act="doctor-new" data-id="${esc(p.id)}">${icon('plus')} Médico</button></div>
    ${docs.length ? `<ul class="rows">${docs.map((d) => `<li><button class="row-main" data-act="doctor-edit" data-id="${esc(d.id)}"><span class="item-text"><strong>${esc(d.name)} ${d.primary ? '<span class="tag">Principal</span>' : ''}</strong><small>${esc([d.specialty, d.clinic].filter(Boolean).join(' · '))}</small>${d.address ? `<small>${esc(d.address)}</small>` : ''}${d.notes ? `<small>${esc(d.notes)}</small>` : ''}</span></button>${phoneLink(d.phone)}</li>`).join('')}</ul>` : '<p class="muted">Nenhum médico cadastrado.</p>'}
  </section>
  <section class="card"><div class="card-head"><h2>${icon('phone')} Contatos de emergência</h2><button class="btn primary sm" data-act="contact-new" data-id="${esc(p.id)}">${icon('plus')} Contato</button></div>
    ${cts.length ? `<ul class="rows">${cts.map((c) => `<li><button class="row-main" data-act="contact-edit" data-id="${esc(c.id)}"><span class="item-text"><strong>${esc(c.name)} ${c.first ? '<span class="tag bad">Acionar primeiro</span>' : ''}</strong><small>${esc(c.relation || '')}</small>${c.phone2 ? `<small>Secundário: ${esc(c.phone2)}</small>` : ''}${c.notes ? `<small>${esc(c.notes)}</small>` : ''}</span></button>${phoneLink(c.phone)}</li>`).join('')}</ul>` : '<p class="muted">Cadastre ao menos um contato e defina quem deve ser acionado primeiro.</p>'}
  </section></div>`;
}
on('doctor-new', (ds) => editDoctor(ds.id));
on('doctor-edit', (ds) => { const d = S().get('doctors', ds.id); if (d) editDoctor(d.patientId, d); });
on('contact-new', (ds) => editContact(ds.id));
on('contact-edit', (ds) => { const c = S().get('contacts', ds.id); if (c) editContact(c.patientId, c); });

function tabAgenda(p) {
  const all = S().byPatient('appts', p.id);
  const today = ymd();
  const next = all.filter((a) => a.date >= today && a.status !== 'canceled').sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const past = all.filter((a) => a.date < today || a.status === 'canceled').sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  return `<section class="card"><div class="card-head"><h2>Consultas, exames e terapias</h2><button class="btn primary sm" data-act="appt-new">${icon('plus')} Compromisso</button></div>
    ${next.length ? apptList(next, { showPatient: false }) : '<p class="muted">Nenhum compromisso futuro.</p>'}
    ${past.length ? `<h3 class="sub">Anteriores</h3>${apptList(past, { showPatient: false })}` : ''}</section>`;
}

export function tabAnexos(p) {
  const s = S();
  const list = s.byPatient('attachments', p.id).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return `<section class="card"><div class="card-head"><h2>${icon('clip')} Anexos</h2>${s.canUpload ? `<button class="btn primary sm" data-act="att-new" data-id="${esc(p.id)}">${icon('upload')} Adicionar</button>` : ''}</div>
    ${!s.canUpload ? '<p class="note">Sua conta não tem permissão para enviar arquivos neste CareLife. Peça a quem administra o acesso para ajustar.</p>' : ''}
    ${list.length ? `<ul class="att-grid">${list.map((a) => {
      const url = s.fileUrl(a.fileId);
      const img = /^image\//.test(a.contentType || '');
      return `<li class="att">${img ? `<button class="att-img" data-act="att-open" data-id="${esc(a.id)}" aria-label="Abrir ${esc(a.name)}"><img src="${esc(url)}" alt="${esc(a.name)}"></button>` : `<button class="att-file" data-act="att-open" data-id="${esc(a.id)}">${icon('report')}<span>PDF</span></button>`}
      <span class="item-text"><strong>${esc(a.name)}</strong><small>${esc(ATT_LABEL[a.category] || '')} · ${fmtDate(a.date)}</small></span>
      <button class="icon-btn" data-act="att-del" data-id="${esc(a.id)}" aria-label="Excluir anexo ${esc(a.name)}">${icon('trash')}</button></li>`;
    }).join('')}</ul>` : '<p class="muted">Guarde aqui receitas, exames, documentos e orientações médicas.</p>'}</section>`;
}
on('att-new', (ds) => addAttachment(ds.id));
on('att-open', async (ds) => {
  const a = S().get('attachments', ds.id);
  if (!a) return;
  const img = /^image\//.test(a.contentType || '');
  const url = await S().a.fileUrl(a.fileId);
  const sh = sheet({
    title: a.name, cls: 'wide',
    body: img ? `<img class="att-view" src="${esc(url)}" alt="${esc(a.name)}">` : `<p>${icon('report')} Arquivo PDF (${esc(ATT_LABEL[a.category] || 'documento')}). Baixe para abrir no seu aparelho.</p>`,
    foot: `<button class="btn primary lg" data-k="dl">${icon('download')} Baixar arquivo</button>`,
  });
  sh.el.querySelector('[data-k="dl"]').addEventListener('click', async () => {
    try {
      const blob = await S().fileBlob(a.fileId);
      const ext = img ? (a.contentType.split('/')[1] || 'jpg') : 'pdf';
      await S().saveFile(/\.\w{2,4}$/.test(a.name) ? a.name : `${a.name}.${ext}`, blob);
    } catch (e) { if (e?.code !== 'declined') toast(friendlyError(e), 'error'); }
  });
});
on('att-del', async (ds) => {
  const a = S().get('attachments', ds.id);
  if (!a || !(await confirmBox(`Excluir o anexo "${a.name}"? O arquivo é apagado de forma definitiva.`, { danger: true, ok: 'Excluir' }))) return;
  try { await S().a.deleteFile(a.fileId); } catch {}
  await S().remove('attachments', a.id, a.name);
  toast('Anexo excluído.');
});

// ---------------- histórico ----------------
const HIST_CATS = [['', 'Tudo'], ['report', 'Relatórios'], ['med-done', 'Medicamentos administrados'], ['med-missed', 'Não administrados'], ['routine', 'Atividades'], ['vital', 'Sinais vitais'], ['appt', 'Consultas e exames'], ['occ', 'Ocorrências'], ['care', 'Cuidados especiais']];

export async function buildHistory(pid, from, to) {
  const s = S();
  const [logs, reps] = await Promise.all([s.fetchRange('logs', from, to), s.fetchRange('reports', from, to)]);
  const ev = [];
  for (const l of logs.filter((x) => x.patientId === pid)) {
    for (const [key, r] of Object.entries(l.items || {})) {
      const isMed = r.kind === 'med' || key.startsWith('med:');
      ev.push({ at: r.at, cat: isMed ? (r.status === 'done' ? 'med-done' : 'med-missed') : 'routine', ic: isMed ? 'pill' : 'list',
        title: `${r.title || 'Registro'}${r.dose ? ` (${r.dose})` : ''}`,
        text: `${isMed ? (r.status === 'done' ? 'Administrado' : 'Não administrado') : (r.status === 'done' ? 'Realizado' : 'Não realizado')} · programado ${r.time || '—'}${r.reason ? ` · motivo: ${r.reason}` : ''}${r.notes ? ` · ${r.notes}` : ''}${r.byName ? ` · por ${r.byName}` : ''}`,
        bad: r.status !== 'done' });
    }
    for (const v of l.vitals || []) ev.push({ at: v.at, cat: 'vital', ic: 'pulse', title: VITALS[v.type]?.label, text: `${vitalText(v)}${v.notes ? ` · ${v.notes}` : ''}` });
  }
  for (const r of reps.filter((x) => x.patientId === pid)) {
    const t = r.end || r.start;
    const at = `${r.date}T${t || '23:59'}:00`;
    ev.push({ at, noTime: !t, cat: 'report', ic: 'report', title: `Relatório diário de ${fmtDate(r.date)}`, text: (r.general || r.text || '').slice(0, 160), act: `data-act="report-view" data-id="${esc(r.id)}"` });
    if (r.occurrences) ev.push({ at, noTime: !t, cat: 'occ', ic: 'alert', title: 'Ocorrência', text: r.occurrences, bad: true });
  }
  for (const a of s.byPatient('appts', pid).filter((a) => a.date >= from && a.date <= to && a.status !== 'canceled')) {
    ev.push({ at: `${a.date}T${a.time || '00:00'}:00`, cat: 'appt', ic: 'steth', title: `${APPT_KINDS[a.kind] || 'Compromisso'}${a.title ? ` · ${a.title}` : ''}`, text: `${{ scheduled: 'Agendado', done: 'Realizado', missed: 'Não compareceu' }[a.status || 'scheduled']}${a.professional ? ` · ${a.professional}` : ''}${a.place ? ` · ${a.place}` : ''}` });
  }
  for (const m of s.all('audit')) for (const e of m.entries || []) {
    if (e.patientId === pid && e.entity === 'care' && e.at.slice(0, 10) >= from && e.at.slice(0, 10) <= to) {
      ev.push({ at: e.at, cat: 'care', ic: 'shield', title: `Cuidado especial ${e.action}`, text: e.summary });
    }
  }
  return ev.sort((a, b) => b.at.localeCompare(a.at));
}

export function tabHistorico(p) {
  const h = ctx.ui.hist ||= { from: addDays(ymd(), -30), to: ymd(), cat: '' };
  const key = `${p.id}|${h.from}|${h.to}|${S().all('logs').length}|${S().all('reports').length}|${S().all('appts').length}`;
  if (h.key !== key && !h.loading) {
    h.loading = true;
    buildHistory(p.id, h.from, h.to).then((ev) => { h.events = ev; h.key = key; h.error = ''; })
      .catch((e) => { h.error = friendlyError(e); h.key = key; })
      .finally(() => { h.loading = false; ctx.rerender(); });
  }
  const ev = (h.key === key ? h.events || [] : []).filter((e) => !h.cat || e.cat === h.cat);
  let lastDay = '';
  return `<section class="card"><h2>${icon('history')} Histórico do paciente</h2>
    <div class="filters"><label class="field"><span>De</span><input type="date" value="${h.from}" data-change="hist-from"></label>
    <label class="field"><span>Até</span><input type="date" value="${h.to}" data-change="hist-to"></label>
    <label class="field"><span>Categoria</span><select data-change="hist-cat">${HIST_CATS.map(([v, l]) => `<option value="${v}" ${h.cat === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    ${h.error ? `<p class="err">${esc(h.error)}</p>` : ''}
    ${h.key !== key ? '<p class="muted">Carregando histórico…</p>' : ev.length ? `<ol class="timeline">${ev.map((e) => {
      const d = e.at.length > 10 ? ymd(new Date(e.at)) : e.at;
      const dayHead = d !== lastDay ? `<li class="tl-day">${esc(fmtDate(d, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }))}</li>` : '';
      lastDay = d;
      return `${dayHead}<li class="tl ${e.bad ? 'bad' : ''}">${icon(e.ic)}<div>${e.noTime ? '' : `<b>${esc(hm(new Date(e.at)))}</b> `}<strong>${esc(e.title)}</strong>${e.text ? `<p>${esc(e.text)}</p>` : ''}${e.act ? `<button class="btn ghost sm" ${e.act}>Abrir relatório</button>` : ''}</div></li>`;
    }).join('')}</ol>` : '<p class="muted">Nenhum registro neste período.</p>'}
  </section>`;
}
on('hist-from', (ds, el) => { ctx.ui.hist.from = el.value; ctx.rerender(); });
on('hist-to', (ds, el) => { ctx.ui.hist.to = el.value; ctx.rerender(); });
on('hist-cat', (ds, el) => { ctx.ui.hist.cat = el.value; ctx.rerender(); });

// ---------------- arquivar, exportar, excluir ----------------
on('patient-archive', async (ds) => {
  const p = S().get('patients', ds.id);
  if (!p.archived && !(await confirmBox(`Arquivar ${p.name}? Ele sai da agenda e do painel, mas todos os dados são mantidos.`, { ok: 'Arquivar' }))) return;
  await S().save('patients', { ...p, archived: !p.archived }, p.archived ? 'paciente reativado' : 'paciente arquivado');
  toast(p.archived ? 'Paciente reativado.' : 'Paciente arquivado.');
});

on('patient-export', async (ds) => {
  try {
    const dump = await S().exportPatient(ds.id);
    const p = S().get('patients', ds.id);
    await S().saveFile(`carelife-${norm(p.name).replace(/[^a-z0-9]+/g, '-')}-${ymd()}.json`, JSON.stringify(dump, null, 2));
    await S().audit('exportou', 'patients', ds.id, ds.id, 'dados do paciente');
  } catch (e) { if (e?.code !== 'declined') toast(friendlyError(e), 'error'); }
});

on('patient-delete', (ds) => {
  const p = S().get('patients', ds.id);
  const sh = sheet({
    title: 'Excluir definitivamente', cls: 'small',
    body: `<p class="lead">Isto apaga <b>${esc(p.name)}</b> e todos os registros ligados a ele: rotina, medicamentos, administrações, relatórios, sinais vitais, contatos, médicos e anexos.</p>
      <p class="err-text">Não é possível desfazer. Se quiser apenas encerrar o acompanhamento, use "Arquivar".</p>
      <label class="field"><span>Digite o nome do paciente para confirmar</span><input id="del-confirm" autocomplete="off"></label>`,
    foot: `<button class="btn ghost" data-close>Cancelar</button><button class="btn danger" id="del-go" disabled>Excluir tudo</button>`,
  });
  const input = sh.el.querySelector('#del-confirm'), go = sh.el.querySelector('#del-go');
  input.addEventListener('input', () => { go.disabled = norm(input.value.trim()) !== norm(p.name.trim()); });
  go.addEventListener('click', async () => {
    go.disabled = true; go.textContent = 'Excluindo…';
    try { await S().deletePatientCascade(p.id); sh.close(); toast('Paciente e registros excluídos.'); ctx.go('pacientes'); }
    catch (e) { toast(friendlyError(e), 'error'); go.disabled = false; go.textContent = 'Excluir tudo'; }
  });
});

on('vital-new', (ds) => addVital(ds.pid || ''));
