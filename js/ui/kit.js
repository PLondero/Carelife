// Componentes reutilizáveis: folha modal, confirmação, aviso, formulário declarativo.
import { esc, WEEKDAYS } from '../core/util.js';
import { icon } from './icons.js';

const layer = () => document.getElementById('layer');

/** Abre uma folha (bottom sheet no celular, diálogo no computador). */
export function sheet({ title, body, foot = '', cls = '', onClose } = {}) {
  const el = document.createElement('div');
  el.className = 'sheet-wrap';
  el.innerHTML = `<div class="sheet ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header class="sheet-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Fechar">${icon('x')}</button></header>
    <div class="sheet-body">${body}</div>${foot ? `<footer class="sheet-foot">${foot}</footer>` : ''}</div>`;
  const prevFocus = document.activeElement;
  const close = () => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 160);
    document.removeEventListener('keydown', onKey);
    onClose?.();
    prevFocus?.focus?.();
  };
  const onKey = (e) => { if (e.key === 'Escape' && layer().lastElementChild === el) close(); };
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  layer().appendChild(el);
  requestAnimationFrame(() => el.querySelector('input,textarea,select,button:not([data-close])')?.focus({ preventScroll: true }));
  return { el, close };
}

export function confirmBox(message, { title = 'Confirmar', ok = 'Confirmar', danger = false, detail = '' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const s = sheet({
      title, cls: 'small',
      body: `<p class="lead">${esc(message)}</p>${detail ? `<p class="muted">${esc(detail)}</p>` : ''}`,
      foot: `<button class="btn ghost" data-close>Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button>`,
      onClose: () => { if (!answered) resolve(false); },
    });
    s.el.querySelector('[data-ok]').addEventListener('click', () => { answered = true; resolve(true); s.close(); });
  });
}

/** Pede um texto (ex.: motivo de não administração). */
export function askText(title, label, { required = true, placeholder = '', ok = 'Salvar', value = '' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const s = sheet({
      title, cls: 'small',
      body: `<form class="form" novalidate><label class="field"><span>${esc(label)}</span><textarea name="t" rows="3" placeholder="${esc(placeholder)}">${esc(value)}</textarea></label><p class="err" hidden>Preencha este campo.</p></form>`,
      foot: `<button class="btn ghost" data-close>Cancelar</button><button class="btn primary" data-ok>${esc(ok)}</button>`,
      onClose: () => { if (!answered) resolve(null); },
    });
    const go = (e) => {
      e?.preventDefault();
      const v = s.el.querySelector('textarea').value.trim();
      if (required && !v) { s.el.querySelector('.err').hidden = false; return; }
      answered = true; resolve(v); s.close();
    };
    s.el.querySelector('[data-ok]').addEventListener('click', go);
    s.el.querySelector('form').addEventListener('submit', go);
  });
}

export function toast(msg, type = 'info', ms = 3200) {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.setAttribute('role', type === 'error' ? 'alert' : 'status');
  t.textContent = msg;
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copiado para a área de transferência.', 'ok'); return true; }
  catch {
    const s = sheet({ title: 'Copiar texto', body: `<p class="muted">Selecione e copie o texto abaixo.</p><textarea class="copy-area" rows="12" readonly>${esc(text)}</textarea>` });
    const ta = s.el.querySelector('textarea'); ta.focus(); ta.select();
    return false;
  }
}

// ---------------- formulário declarativo ----------------
// Campo: { k, label, type, req, options:[[v,l]], ph, hint, full, when:(vals)=>bool, rows }

function fieldHtml(f, v) {
  const id = `f-${f.k}`;
  const req = f.req ? ' required' : '';
  const val = v ?? f.def ?? '';
  const lab = `<span>${esc(f.label)}${f.req ? ' <b class="req">*</b>' : ''}</span>`;
  const hint = f.hint ? `<small class="hint">${esc(f.hint)}</small>` : '';
  let ctl;
  switch (f.type) {
    case 'section': return `<h3 class="form-sec ${f.full !== false ? 'full' : ''}">${esc(f.label)}</h3>`;
    case 'textarea': ctl = `<textarea id="${id}" name="${f.k}" rows="${f.rows || 3}" placeholder="${esc(f.ph || '')}"${req}>${esc(val)}</textarea>`; break;
    case 'select': ctl = `<select id="${id}" name="${f.k}"${req}>${(f.options || []).map(([o, l]) => `<option value="${esc(o)}"${String(o) === String(val) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`; break;
    case 'checkbox': return `<label class="check ${f.full ? 'full' : ''}" data-field="${f.k}"><input type="checkbox" id="${id}" name="${f.k}"${val ? ' checked' : ''}><span>${esc(f.label)}</span>${hint}</label>`;
    case 'weekdays': {
      const sel = new Set((val || []).map(Number));
      ctl = `<div class="chips" role="group" aria-label="${esc(f.label)}">${WEEKDAYS.map((d, i) => `<label class="chip"><input type="checkbox" name="${f.k}" value="${i}"${sel.has(i) ? ' checked' : ''}><span>${d}</span></label>`).join('')}</div>`;
      break;
    }
    case 'times': {
      const list = (val && val.length ? val : ['08:00']);
      ctl = `<div class="times" data-times="${f.k}">${list.map((t) => timeRow(f.k, t)).join('')}<button type="button" class="btn ghost sm" data-add-time="${f.k}">${icon('plus')} Adicionar horário</button></div>`;
      break;
    }
    case 'money':
      ctl = `<span class="money-in"><b aria-hidden="true">R$</b><input id="${id}" name="${f.k}" type="text" inputmode="decimal" autocomplete="off" value="${esc(val)}" placeholder="${esc(f.ph || '0,00')}"${req}></span>`;
      break;
    case 'photo':
      ctl = `<div class="photo-field"><input type="file" id="${id}" name="${f.k}" accept="image/*"><small class="hint">${esc(f.hint || 'Opcional. A imagem é reduzida antes do envio.')}</small></div>`;
      return `<label class="field ${f.full ? 'full' : ''}" data-field="${f.k}">${lab}${ctl}</label>`;
    default: ctl = `<input id="${id}" name="${f.k}" type="${f.type || 'text'}" value="${esc(val)}" placeholder="${esc(f.ph || '')}"${f.type === 'number' ? ' inputmode="decimal" step="any"' : ''}${f.type === 'tel' ? ' inputmode="tel" autocomplete="off"' : ''}${req}>`;
  }
  return `<label class="field ${f.full ? 'full' : ''}" data-field="${f.k}">${lab}${ctl}${hint}</label>`;
}

const timeRow = (k, t) => `<span class="time-row"><input type="time" name="${k}" value="${esc(t)}" required aria-label="Horário"><button type="button" class="icon-btn" data-del-time aria-label="Remover horário">${icon('x')}</button></span>`;

export const formHtml = (fields, values = {}) =>
  `<form class="form grid" novalidate>${fields.map((f) => fieldHtml(f, values[f.k])).join('')}<p class="err full" hidden></p></form>`;

export function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === 'section') continue;
    if (f.type === 'checkbox') out[f.k] = form.elements[f.k]?.checked || false;
    else if (f.type === 'weekdays') out[f.k] = [...form.querySelectorAll(`input[name="${f.k}"]:checked`)].map((i) => Number(i.value));
    else if (f.type === 'times') out[f.k] = [...new Set([...form.querySelectorAll(`input[name="${f.k}"]`)].map((i) => i.value).filter(Boolean))].sort();
    else if (f.type === 'photo') out[f.k] = form.elements[f.k]?.files?.[0] || null;
    else out[f.k] = (form.elements[f.k]?.value ?? '').trim();
  }
  return out;
}

function applyWhen(form, fields) {
  const vals = readForm(form, fields);
  for (const f of fields) if (f.when) {
    const el = form.querySelector(`[data-field="${f.k}"]`);
    if (el) el.hidden = !f.when(vals);
  }
}

export function validate(form, fields) {
  const vals = readForm(form, fields);
  for (const f of fields) {
    if (!f.req || (f.when && !f.when(vals))) continue;
    const v = vals[f.k];
    if (v === '' || v == null || (Array.isArray(v) && !v.length)) return `Preencha: ${f.label}.`;
  }
  for (const f of fields) {
    if (f.type === 'weekdays' && (!f.when || f.when(vals)) && f.reqIf?.(vals) && !vals[f.k].length) return `Escolha ao menos um dia da semana.`;
    if (f.type === 'times' && (!f.when || f.when(vals)) && !vals[f.k].length) return 'Informe ao menos um horário.';
  }
  return '';
}

/** Formulário em folha modal, com salvar e excluir opcionais. */
export function openForm({ title, fields, values = {}, onSave, onDelete, saveLabel = 'Salvar', intro = '' }) {
  const s = sheet({
    title, cls: 'wide',
    body: `${intro}${formHtml(fields, values)}`,
    foot: `${onDelete ? `<button class="btn danger-ghost" data-del>${icon('trash')} Excluir</button>` : ''}<span class="grow"></span><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" data-save>${esc(saveLabel)}</button>`,
  });
  const form = s.el.querySelector('form');
  const err = form.querySelector('.err');
  applyWhen(form, fields);
  form.addEventListener('change', () => applyWhen(form, fields));
  form.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add-time]');
    if (add) { add.insertAdjacentHTML('beforebegin', timeRow(add.dataset.addTime, '')); add.previousElementSibling.querySelector('input').focus(); }
    const del = e.target.closest('[data-del-time]');
    if (del && form.querySelectorAll('.time-row').length > 1) del.parentElement.remove();
  });
  const save = async (e) => {
    e?.preventDefault();
    const msg = validate(form, fields);
    if (msg) { err.textContent = msg; err.hidden = false; return; }
    const btn = s.el.querySelector('[data-save]');
    btn.disabled = true; btn.textContent = 'Salvando…';
    try { await onSave(readForm(form, fields)); s.close(); }
    catch (x) { err.textContent = friendlyError(x); err.hidden = false; btn.disabled = false; btn.textContent = saveLabel; }
  };
  s.el.querySelector('[data-save]').addEventListener('click', save);
  form.addEventListener('submit', save);
  s.el.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (await onDelete()) s.close();
  });
  return s;
}

export function friendlyError(e) {
  const c = e?.code;
  if (c === 'quota_exceeded') return 'O espaço de armazenamento está cheio. Exporte um backup e remova registros antigos.';
  if (c === 'resource_exhausted') return 'Muitas operações em pouco tempo. Aguarde alguns segundos e tente novamente.';
  if (c === 'permission_denied') return 'Sem permissão para esta ação. Fale com a Londero Company.';
  if (c === 'invalid_argument') return 'Sua conta não tem permissão para salvar aqui, ou o registro é grande demais.';
  if (c === 'revoked' || c === 'not_granted' || c === 'unavailable') return 'Sem conexão com o banco de dados. Tente novamente em instantes.';
  return e?.message || 'Não foi possível concluir. Tente novamente.';
}

/** Reduz uma imagem para JPEG (máx. 1280px) antes de enviar. */
export async function shrinkImage(file, max = 1280, q = 0.82) {
  if (!file || !/^image\//.test(file.type) || file.type === 'image/svg+xml') return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', q));
  } catch { return file; } finally { URL.revokeObjectURL(url); }
}

export const empty = (ic, title, text, action = '') =>
  `<div class="empty">${icon(ic)}<h3>${esc(title)}</h3><p>${esc(text)}</p>${action}</div>`;
