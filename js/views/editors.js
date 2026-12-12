// Esquemas de formulário e editores de cada entidade.
import { ctx } from '../core/ctx.js';
import { ymd, hm } from '../core/util.js';
import { openForm, confirmBox, toast, shrinkImage, friendlyError } from '../ui/kit.js';
import { FREQS, APPT_KINDS } from '../domain/schedule.js';
import { VITALS } from '../domain/records.js';

const S = () => ctx.store;
const opts = (o) => Object.entries(o);

export const BLOOD = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Não sabe'].map((b) => [b, b || '—']);
export const CARE_CATS = ['Risco de queda', 'Dificuldade de locomoção', 'Acompanhamento constante', 'Restrição alimentar', 'Alergia', 'Dificuldade de comunicação', 'Equipamentos específicos', 'Cuidados no banho', 'Cuidados na alimentação', 'Restrição de movimentos', 'Outra orientação'];
export const ROUTINE_SUGGEST = ['Acordar', 'Higiene pessoal', 'Banho', 'Escovação dos dentes', 'Café da manhã', 'Almoço', 'Lanche', 'Jantar', 'Caminhada', 'Exercícios físicos', 'Fisioterapia', 'Troca de roupas', 'Troca de fraldas', 'Hidratação', 'Descanso', 'Sono', 'Mudança de decúbito', 'Registro de pressão arterial'];
const ROUTES = ['Oral', 'Sublingual', 'Injetável', 'Tópica', 'Inalatória', 'Colírio', 'Gotas', 'Sonda', 'Outra'].map((r) => [r, r]);
const ATT_CATS = [['receita', 'Receita médica'], ['exame', 'Exame'], ['documento', 'Documento'], ['orientacao', 'Orientação médica'], ['outro', 'Outro']];
export const ATT_LABEL = Object.fromEntries(ATT_CATS);

const recurrence = (dateReq = false) => [
  { k: 'freq', label: 'Frequência', type: 'select', options: FREQS, def: 'daily' },
  { k: 'weekdays', label: 'Dias da semana', type: 'weekdays', full: true, when: (v) => v.freq === 'weekly', reqIf: (v) => v.freq === 'weekly' },
  { k: 'everyN', label: 'Repetir a cada (dias)', type: 'number', def: 2, when: (v) => v.freq === 'interval' },
  { k: 'date', label: 'Data', type: 'date', req: true, def: ymd(), when: (v) => v.freq === 'once' },
  { k: 'startDate', label: 'Data de início', type: 'date', req: dateReq, def: ymd(), when: (v) => v.freq !== 'once' },
  { k: 'endDate', label: 'Data de término', type: 'date', hint: 'Deixe em branco se for contínuo.', when: (v) => v.freq !== 'once' },
];

async function withPhoto(vals, prev, key = 'photo') {
  const file = vals[key];
  delete vals[key];
  if (!file) return vals;
  if (!S().canUpload) throw new Error('O envio de fotos não está disponível nesta conta.');
  const r = await S().upload(await shrinkImage(file, 900));
  return { ...vals, photoId: r.id, photoPrev: prev?.photoId || '' };
}

// ---------- paciente ----------
export const PATIENT_FIELDS = [
  { type: 'section', label: 'Informações pessoais' },
  { k: 'name', label: 'Nome completo', req: true, full: true },
  { k: 'photo', label: 'Foto do paciente', type: 'photo', full: true },
  { k: 'birthDate', label: 'Data de nascimento', type: 'date', hint: 'A idade é calculada automaticamente.' },
  { k: 'phone', label: 'Telefone', type: 'tel' },
  { k: 'address', label: 'Endereço completo', full: true, ph: 'Rua, número, complemento, bairro, cidade' },
  { k: 'guardianName', label: 'Responsável legal' },
  { k: 'guardianPhone', label: 'Telefone do responsável', type: 'tel' },
  { type: 'section', label: 'Informações médicas' },
  { k: 'diseases', label: 'Enfermidades diagnosticadas', type: 'textarea', full: true, rows: 2 },
  { k: 'allergies', label: 'Alergias', type: 'textarea', full: true, rows: 2, ph: 'Deixe em branco se não houver' },
  { k: 'bloodType', label: 'Tipo sanguíneo', type: 'select', options: BLOOD },
  { k: 'healthPlan', label: 'Plano de saúde' },
  { k: 'planNumber', label: 'Número da carteirinha' },
  { k: 'history', label: 'Histórico médico', type: 'textarea', full: true, rows: 3 },
  { k: 'medicalNotes', label: 'Observações médicas importantes', type: 'textarea', full: true, rows: 3 },
];

export function editPatient(p) {
  openForm({
    title: p ? 'Editar paciente' : 'Novo paciente',
    fields: PATIENT_FIELDS,
    values: p || {},
    onSave: async (v) => {
      const doc = await withPhoto(v, p);
      const old = doc.photoPrev; delete doc.photoPrev;
      const saved = await S().save('patients', { ...(p || {}), ...doc });
      if (old && old !== saved.photoId) S().a.deleteFile(old).catch(() => {});
      toast(p ? 'Paciente atualizado.' : 'Paciente cadastrado.', 'ok');
      if (!p) ctx.go('paciente-' + saved.id);
    },
  });
}

// ---------- médico ----------
const DOCTOR_FIELDS = [
  { k: 'name', label: 'Nome completo', req: true, full: true },
  { k: 'specialty', label: 'Especialidade' },
  { k: 'phone', label: 'Telefone de contato', type: 'tel' },
  { k: 'clinic', label: 'Clínica ou hospital' },
  { k: 'address', label: 'Endereço de atendimento' },
  { k: 'notes', label: 'Observações', type: 'textarea', full: true, rows: 2 },
  { k: 'primary', label: 'Médico principal', type: 'checkbox', full: true },
];

async function onlyOne(col, pid, flag, keepId) {
  for (const d of S().byPatient(col, pid)) if (d[flag] && d.id !== keepId) await S().save(col, { ...d, [flag]: false }, false);
}

export function editDoctor(pid, d) {
  openForm({
    title: d ? 'Editar médico' : 'Novo médico',
    fields: DOCTOR_FIELDS, values: d || { primary: !S().byPatient('doctors', pid).length },
    onSave: async (v) => {
      const saved = await S().save('doctors', { ...(d || {}), ...v, patientId: pid });
      if (v.primary) await onlyOne('doctors', pid, 'primary', saved.id);
      toast('Médico salvo.', 'ok');
    },
    onDelete: d && (async () => {
      if (!(await confirmBox(`Remover ${d.name} dos médicos deste paciente?`, { danger: true, ok: 'Remover' }))) return false;
      await S().remove('doctors', d.id); return true;
    }),
  });
}

// ---------- contato de emergência ----------
const CONTACT_FIELDS = [
  { k: 'name', label: 'Nome do contato', req: true },
  { k: 'relation', label: 'Grau de parentesco' },
  { k: 'phone', label: 'Telefone principal', type: 'tel', req: true },
  { k: 'phone2', label: 'Telefone secundário', type: 'tel' },
  { k: 'notes', label: 'Observações', type: 'textarea', full: true, rows: 2 },
  { k: 'first', label: 'Acionar primeiro em emergências', type: 'checkbox', full: true },
];

export function editContact(pid, c) {
  openForm({
    title: c ? 'Editar contato' : 'Novo contato de emergência',
    fields: CONTACT_FIELDS, values: c || { first: !S().byPatient('contacts', pid).length },
    onSave: async (v) => {
      const saved = await S().save('contacts', { ...(c || {}), ...v, patientId: pid });
      if (v.first) await onlyOne('contacts', pid, 'first', saved.id);
      toast('Contato salvo.', 'ok');
    },
    onDelete: c && (async () => {
      if (!(await confirmBox(`Remover o contato ${c.name}?`, { danger: true, ok: 'Remover' }))) return false;
      await S().remove('contacts', c.id); return true;
    }),
  });
}

// ---------- cuidados especiais ----------
const CARE_FIELDS = [
  { k: 'category', label: 'Tipo de cuidado', type: 'select', options: CARE_CATS.map((c) => [c, c]) },
  { k: 'text', label: 'Orientação', type: 'textarea', req: true, full: true, rows: 3 },
  { k: 'priority', label: 'Prioritário (aparece em destaque no perfil e no painel)', type: 'checkbox', full: true },
];

export function editCare(pid, c) {
  openForm({
    title: c ? 'Editar cuidado especial' : 'Novo cuidado especial',
    fields: CARE_FIELDS, values: c || {},
    onSave: async (v) => { await S().save('care', { ...(c || {}), ...v, patientId: pid }, `${v.category}: ${v.text}`); toast('Cuidado salvo.', 'ok'); },
    onDelete: c && (async () => {
      if (!(await confirmBox('Remover esta orientação de cuidado?', { danger: true, ok: 'Remover' }))) return false;
      await S().remove('care', c.id, `${c.category}: ${c.text}`); return true;
    }),
  });
}

// ---------- rotina ----------
const ROUTINE_FIELDS = [
  { k: 'title', label: 'Atividade', req: true, ph: 'Ex.: Café da manhã' },
  { k: 'time', label: 'Horário', type: 'time', req: true },
  { k: 'description', label: 'Descrição', type: 'textarea', full: true, rows: 2 },
  ...recurrence(),
  { k: 'remind', label: 'Lembrar neste horário', type: 'checkbox', def: true, full: true },
];

export function editRoutine(pid, r) {
  const s = openForm({
    title: r ? 'Editar atividade da rotina' : 'Nova atividade da rotina',
    fields: ROUTINE_FIELDS, values: r || { remind: true },
    intro: r ? '' : `<div class="suggest" role="group" aria-label="Sugestões">${ROUTINE_SUGGEST.map((t) => `<button type="button" class="chip-btn" data-sug="${t}">${t}</button>`).join('')}</div>`,
    onSave: async (v) => { await S().save('routines', { ...(r || {}), ...v, patientId: pid, active: r?.active ?? true }); toast('Atividade salva.', 'ok'); },
    onDelete: r && (async () => {
      if (!(await confirmBox(`Remover "${r.title}" da rotina? Os registros já feitos continuam no histórico.`, { danger: true, ok: 'Remover' }))) return false;
      await S().remove('routines', r.id); return true;
    }),
  });
  s.el.querySelectorAll('[data-sug]').forEach((b) => b.addEventListener('click', () => {
    const i = s.el.querySelector('[name="title"]'); i.value = b.dataset.sug; s.el.querySelector('[name="time"]').focus();
  }));
}

// ---------- medicamento ----------
export function medFields(pid) {
  const docs = S().byPatient('doctors', pid);
  return [
    { k: 'name', label: 'Nome do medicamento', req: true },
    { k: 'dosage', label: 'Dosagem', req: true, ph: 'Ex.: 50 mg' },
    { k: 'qty', label: 'Quantidade por administração', ph: 'Ex.: 1 comprimido' },
    { k: 'route', label: 'Forma de administração', type: 'select', options: ROUTES },
    { k: 'times', label: 'Horários', type: 'times', full: true },
    ...recurrence(true),
    { k: 'doctorId', label: 'Médico que prescreveu', type: 'select', options: [['', docs.length ? '—' : 'Nenhum médico cadastrado'], ...docs.map((d) => [d.id, d.name])] },
    { k: 'photo', label: 'Foto do medicamento', type: 'photo' },
    { k: 'instructions', label: 'Instruções especiais', type: 'textarea', full: true, rows: 2, ph: 'Ex.: em jejum, com água' },
    { k: 'notes', label: 'Observações', type: 'textarea', full: true, rows: 2 },
  ].map((f) => (f.k === 'date' ? { ...f } : f));
}

export function editMed(pid, m) {
  openForm({
    title: m ? 'Editar medicamento' : 'Novo medicamento',
    fields: medFields(pid), values: m || { times: ['08:00'] },
    intro: '<p class="note">O CareLife apenas organiza e registra a prescrição. Siga sempre a orientação do médico responsável.</p>',
    onSave: async (v) => {
      const doc = await withPhoto(v, m);
      const old = doc.photoPrev; delete doc.photoPrev;
      if (doc.freq === 'once') doc.times = doc.times?.length ? doc.times : [];
      const saved = await S().save('meds', { ...(m || {}), ...doc, patientId: pid, active: m?.active ?? true });
      if (old && old !== saved.photoId) S().a.deleteFile(old).catch(() => {});
      toast('Medicamento salvo.', 'ok');
    },
    onDelete: m && (async () => {
      if (!(await confirmBox(`Remover ${m.name}? Os registros de administração já feitos continuam no histórico.`, { danger: true, ok: 'Remover' }))) return false;
      await S().remove('meds', m.id); return true;
    }),
  });
}

// ---------- compromissos ----------
const REMIND = [['0', 'Sem lembrete'], ['30', '30 minutos antes'], ['60', '1 hora antes'], ['120', '2 horas antes'], ['1440', '1 dia antes'], ['2880', '2 dias antes']];
export function apptFields(pid) {
  const pats = S().activePatients();
  return [
    ...(pid ? [] : [{ k: 'patientId', label: 'Paciente', type: 'select', req: true, full: true, options: pats.map((p) => [p.id, p.name]) }]),
    { k: 'kind', label: 'Tipo', type: 'select', options: opts(APPT_KINDS), def: 'consulta' },
    { k: 'title', label: 'Descrição', ph: 'Ex.: Cardiologista – revisão' },
    { k: 'date', label: 'Data', type: 'date', req: true, def: ymd() },
    { k: 'time', label: 'Horário', type: 'time', req: true },
    { k: 'place', label: 'Local', full: true },
    { k: 'professional', label: 'Médico ou profissional' },
    { k: 'remindMin', label: 'Lembrete antecipado', type: 'select', options: REMIND, def: '1440' },
    { k: 'status', label: 'Situação', type: 'select', options: [['scheduled', 'Agendado'], ['done', 'Realizado'], ['missed', 'Não compareceu'], ['canceled', 'Cancelado']], def: 'scheduled' },
    { k: 'notes', label: 'Observações', type: 'textarea', full: true, rows: 2 },
  ];
}

export function editAppt(pid, a) {
  if (!pid && !a && !S().activePatients().length) { toast('Cadastre um paciente primeiro.', 'error'); return; }
  openForm({
    title: a ? 'Editar compromisso' : 'Novo compromisso',
    fields: apptFields(a ? a.patientId : pid), values: a || {},
    onSave: async (v) => { await S().save('appts', { ...(a || {}), ...v, patientId: a?.patientId || pid || v.patientId }, `${APPT_KINDS[v.kind]} ${v.date}`); toast('Compromisso salvo.', 'ok'); },
    onDelete: a && (async () => {
      if (!(await confirmBox('Excluir este compromisso?', { danger: true, ok: 'Excluir' }))) return false;
      await S().remove('appts', a.id, `${APPT_KINDS[a.kind]} ${a.date}`); return true;
    }),
  });
}

// ---------- sinais vitais ----------
export function addVital(pid, preset) {
  const pats = S().activePatients();
  const fields = [
    ...(pid ? [] : [{ k: 'patientId', label: 'Paciente', type: 'select', req: true, full: true, options: pats.map((p) => [p.id, p.name]) }]),
    { k: 'type', label: 'Medida', type: 'select', options: Object.entries(VITALS).map(([k, v]) => [k, `${v.label} (${v.unit})`]), def: preset || 'bp' },
    { k: 'v1', label: 'Valor', type: 'number', req: true, hint: 'Na pressão: sistólica (máxima).' },
    { k: 'v2', label: 'Diastólica (mínima)', type: 'number', req: true, when: (v) => v.type === 'bp' },
    { k: 'date', label: 'Data', type: 'date', req: true, def: ymd() },
    { k: 'time', label: 'Horário', type: 'time', req: true, def: hm() },
    { k: 'notes', label: 'Observações', full: true },
  ];
  if (!pid && !pats.length) { toast('Cadastre um paciente primeiro.', 'error'); return; }
  openForm({
    title: 'Registrar sinal vital', fields,
    onSave: async (v) => {
      const at = new Date(`${v.date}T${v.time}:00`).toISOString();
      await S().addVital(pid || v.patientId, { type: v.type, v1: Number(v.v1), v2: v.type === 'bp' ? Number(v.v2) : null, at, localDate: v.date, notes: v.notes });
      toast('Sinal vital registrado.', 'ok');
    },
  });
}

// ---------- anexos ----------
export function addAttachment(pid) {
  if (!S().canUpload) { toast('O envio de arquivos não está disponível para esta conta.', 'error'); return; }
  openForm({
    title: 'Adicionar anexo',
    fields: [
      { k: 'category', label: 'Tipo', type: 'select', options: ATT_CATS },
      { k: 'name', label: 'Descrição', ph: 'Ex.: Receita Dr. Silva – março' },
      { k: 'file', label: 'Arquivo (foto ou PDF)', type: 'text', full: true },
    ].filter((f) => f.k !== 'file'),
    intro: '<label class="field full"><span>Arquivo (foto ou PDF) <b class="req">*</b></span><input type="file" id="att-file" accept="image/*,application/pdf"></label>',
    saveLabel: 'Enviar',
    onSave: async (v) => {
      const input = document.getElementById('att-file');
      const file = input?.files?.[0];
      if (!file) throw new Error('Escolha um arquivo.');
      const blob = /^image\//.test(file.type) ? await shrinkImage(file, 1800, 0.85) : file;
      let r;
      try { r = await S().upload(blob); } catch (e) { throw new Error(e?.message || friendlyError(e)); }
      await S().save('attachments', { patientId: pid, fileId: r.id, name: v.name || file.name, fileName: file.name, contentType: blob.type || file.type, size: blob.size, category: v.category, date: ymd() }, v.name || file.name);
      toast('Anexo enviado.', 'ok');
    },
  });
}
