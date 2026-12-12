// "Mais": Financeiro, Médicos, Histórico, Documentos, Configurações e Sair.
import { ctx, on } from '../core/ctx.js';
import { esc, telHref } from '../core/util.js';
import { icon } from '../ui/icons.js';
import { empty } from '../ui/kit.js';
import { editDoctor } from './editors.js';
import { tabHistorico, tabAnexos } from './patients.js';

const S = () => ctx.store;

export const MORE = [
  ['financeiro', 'Financeiro', 'money', 'Recebimentos, cobranças e despesas'],
  ['medicos', 'Médicos', 'steth', 'Médicos de todos os pacientes'],
  ['historico', 'Histórico', 'history', 'Tudo o que foi registrado'],
  ['documentos', 'Documentos', 'folder', 'Receitas, exames e anexos'],
  ['configuracoes', 'Configurações', 'gear', 'Sua conta, senha, lembretes e backup'],
];

export function renderMore() {
  return `<header class="page-head"><div><h1>Mais opções</h1></div></header>
  <nav class="more-list">${MORE.map(([k, l, ic, d]) => `<a class="more-btn" href="#${k}">${icon(ic)}<span><strong>${l}</strong><small>${d}</small></span>${icon('next')}</a>`).join('')}
    <button class="more-btn sos" data-act="sos">${icon('sos')}<span><strong>Emergência</strong><small>SAMU, Bombeiros e contatos</small></span>${icon('next')}</button>
    <button class="more-btn" data-act="logout">${icon('logout')}<span><strong>Sair</strong><small>Encerrar a sessão neste aparelho</small></span>${icon('next')}</button>
  </nav>`;
}

function patientPicker(key, label) {
  const pats = S().activePatients();
  if (!pats.length) return { pats, html: empty('users', 'Nenhum paciente cadastrado', 'Cadastre um paciente primeiro.', `<button class="btn primary lg" data-act="patient-new">${icon('plus')} Cadastrar paciente</button>`) };
  if (!pats.some((p) => p.id === ctx.ui[key])) ctx.ui[key] = pats[0].id;
  return {
    pats, p: S().get('patients', ctx.ui[key]),
    html: pats.length > 1 ? `<label class="field pick"><span>${label}</span><select data-change="pick" data-k="${key}">${pats.map((p) => `<option value="${esc(p.id)}" ${p.id === ctx.ui[key] ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : '',
  };
}
on('pick', (ds, el) => { ctx.ui[ds.k] = el.value; ctx.rerender(); });

export function renderDoctors() {
  const s = S();
  const pats = s.activePatients();
  const head = `<header class="page-head"><div><h1>Médicos</h1><p class="muted">Médicos e especialistas de cada paciente.</p></div></header>`;
  if (!pats.length) return head + empty('steth', 'Nenhum paciente cadastrado', 'Cadastre um paciente para registrar os médicos dele.');
  return head + pats.map((p) => {
    const docs = s.byPatient('doctors', p.id).sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0));
    return `<section class="card"><div class="card-head"><h2>${esc(p.name)}</h2><button class="btn ghost" data-act="doc-add" data-id="${esc(p.id)}">${icon('plus')} Adicionar médico</button></div>
      ${docs.length ? `<ul class="fin-list">${docs.map((d) => `<li><div class="fin-main"><strong>${esc(d.name)}${d.primary ? ' · <span class="badge st-done">Principal</span>' : ''}</strong><span>${esc([d.specialty, d.clinic].filter(Boolean).join(' · '))}</span>${d.phone ? `<a class="tel" href="${esc(telHref(d.phone))}">${icon('phone')}<span>${esc(d.phone)}</span></a>` : ''}${d.address ? `<span class="muted">${esc(d.address)}</span>` : ''}</div>
        <div class="fin-acts"><button class="btn ghost" data-act="doc-edit2" data-id="${esc(d.id)}">${icon('edit')} Editar</button></div></li>`).join('')}</ul>` : '<p class="muted">Nenhum médico cadastrado.</p>'}</section>`;
  }).join('');
}
on('doc-add', (ds) => editDoctor(ds.id));
on('doc-edit2', (ds) => { const d = S().get('doctors', ds.id); if (d) editDoctor(d.patientId, d); });

export function renderHistoryPage() {
  const { p, html } = patientPicker('histPid', 'Paciente');
  return `<header class="page-head"><div><h1>Histórico</h1><p class="muted">Medicamentos, atividades, sinais vitais, relatórios e consultas registrados.</p></div></header>${html}${p ? tabHistorico(p) : ''}`;
}

export function renderDocs() {
  const { p, html } = patientPicker('docPid', 'Paciente');
  return `<header class="page-head"><div><h1>Documentos</h1><p class="muted">Receitas, exames, laudos e orientações de cada paciente.</p></div></header>${html}${p ? tabAnexos(p) : ''}`;
}
