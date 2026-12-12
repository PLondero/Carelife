// Ponto de entrada: login controlado pelo administrador, cofre cifrado, shell e rotas.
import { ctx, on, runAction, hasAction } from './core/ctx.js';
import { esc } from './core/util.js';
import { Store, COLLECTIONS } from './data/store.js';
import { ClaudeAdapter } from './data/adapter-claude.js';
import { EncryptedAdapter } from './data/adapter-vault.js';
import { Accounts, ClaudePlatform, LocalPlatform } from './auth/accounts.js';
import { importDataKey, cryptoAvailable, openPack } from './auth/crypto.js';
import { gate, loginScreen, firstAccessScreen, adminSetupScreen, adminLoginScreen, rememberSession, recallSession, forgetSession } from './views/auth.js';
import { adminPanel } from './views/admin.js';
import { icon, brand } from './ui/icons.js';
import { toast, friendlyError, confirmBox, openForm } from './ui/kit.js';
import { startReminders, unlockAudio } from './core/reminders.js';
import { renderDashboard } from './views/dashboard.js';
import { renderPatients, renderPatient } from './views/patients.js';
import { renderAgenda } from './views/agenda.js';
import { renderReports } from './views/reports.js';
import { renderProfile } from './views/profile.js';
import { renderFinance } from './views/finance.js';
import { renderMore, renderDoctors, renderHistoryPage, renderDocs, MORE } from './views/more.js';
import './views/items.js';
import './views/emergency.js';

const NAV = [
  ['inicio', 'Início', 'home'],
  ['pacientes', 'Pacientes', 'users'],
  ['agenda', 'Agenda', 'calendar'],
  ['relatorios', 'Relatórios', 'report'],
  ['mais', 'Mais', 'more'],
];
const VIEWS = {
  inicio: renderDashboard, pacientes: renderPatients, agenda: renderAgenda, relatorios: renderReports, mais: renderMore,
  financeiro: renderFinance, medicos: renderDoctors, historico: renderHistoryPage, documentos: renderDocs, configuracoes: renderProfile,
};
const MORE_KEYS = new Set(['mais', ...MORE.map((m) => m[0])]);
const IDLE_MIN = 30; // sem "Manter conectada": sai sozinho após 30 min sem uso

const $ = (s) => document.querySelector(s);
const main = () => $('#main');

function parseRoute() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('paciente-')) return { name: 'paciente', id: h.slice(9) };
  if (h === 'perfil') return { name: 'configuracoes', id: '' };
  return { name: VIEWS[h] ? h : 'inicio', id: '' };
}

function setNav() {
  const r = ctx.route.name === 'paciente' ? 'pacientes' : ctx.route.name;
  document.querySelectorAll('.tab-link[data-nav]').forEach((a) => a.setAttribute('aria-current', (MORE_KEYS.has(r) ? 'mais' : r) === a.dataset.nav ? 'page' : 'false'));
  document.querySelectorAll('.side-link[data-nav]').forEach((a) => a.setAttribute('aria-current', a.dataset.nav === r ? 'page' : 'false'));
}

function renderShell() {
  const link = (cls, [k, l, ic]) => `<a class="${cls}" href="#${k}" data-nav="${k}">${icon(ic)}<span>${l}</span></a>`;
  const side = [...NAV.slice(0, 4), ...MORE.map(([k, l, ic]) => [k, l, ic])];
  $('#app').className = 'shell';
  $('#app').innerHTML = `
  <aside class="sidebar" aria-label="Navegação principal">
    <a class="side-brand" href="#inicio">${brand(38)}</a>
    <nav>${side.map((n) => link('side-link', n)).join('')}</nav>
    <button class="btn sos block" data-act="sos">${icon('sos')} Emergência</button>
    <div class="side-user"><span>${icon('user')}<b>${esc(ctx.session.name)}</b></span><button class="btn ghost sm" data-act="logout">${icon('logout')} Sair</button></div>
    <p class="powered">Powered by Londero Company</p>
  </aside>
  <div class="main-wrap">
    <header class="topbar"><a href="#inicio" class="top-brand">${brand(30)}</a><span class="sync" id="sync" hidden></span><button class="sos-pill" data-act="sos" aria-label="Emergência">${icon('sos')}<span>Emergência</span></button></header>
    <main id="main" tabindex="-1"></main>
    <footer class="foot">Powered by Londero Company</footer>
  </div>
  <nav class="bottom-nav" aria-label="Navegação principal">${NAV.map((n) => link('tab-link', n)).join('')}</nav>`;
}

let raf = 0;
ctx.rerender = (opts = {}) => {
  if (opts.soft) {
    const a = document.activeElement;
    if (a && main()?.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
  }
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => paint(opts));
};

function paint({ keepFocus } = {}) {
  const m = main();
  if (!m || !ctx.store) return;
  const focusKey = keepFocus && document.activeElement?.dataset?.input;
  const caret = focusKey ? document.activeElement.selectionStart : 0;
  const r = ctx.route;
  let html;
  try { html = r.name === 'paciente' ? renderPatient(r.id) : VIEWS[r.name](); }
  catch (e) { console.error(e); html = `<div class="empty">${icon('alert')}<h3>Algo deu errado nesta tela</h3><p>${esc(e.message)}</p></div>`; }
  m.innerHTML = html;
  if (focusKey) { const el = m.querySelector(`[data-input="${focusKey}"]`); if (el) { el.focus(); el.setSelectionRange(caret, caret); } }
  setNav();
  const sync = $('#sync');
  if (sync) {
    const off = !navigator.onLine || ctx.store.stale;
    sync.hidden = !off;
    sync.textContent = !navigator.onLine ? 'Sem internet · alterações serão enviadas ao reconectar' : 'Sincronizando…';
  }
}

function onRoute() {
  if (!ctx.store) return;
  const prev = ctx.route;
  ctx.route = parseRoute();
  const changed = prev.name !== ctx.route.name || prev.id !== ctx.route.id;
  ctx.rerender();
  if (changed) { window.scrollTo({ top: 0 }); requestAnimationFrame(() => main()?.focus({ preventScroll: true })); }
}

let bound = false;
let lastActive = Date.now();
function bindEvents() {
  if (bound) return;
  bound = true;
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || !hasAction(el.dataset.act)) return;
    if (el.tagName === 'BUTTON') e.preventDefault();
    Promise.resolve(runAction(el.dataset.act, el.dataset, el, e)).catch((x) => toast(friendlyError(x), 'error'));
  });
  document.addEventListener('change', (e) => {
    const el = e.target.closest('[data-change]');
    if (el) Promise.resolve(runAction(el.dataset.change, el.dataset, el, e)).catch((x) => toast(friendlyError(x), 'error'));
  });
  document.addEventListener('input', (e) => {
    const el = e.target.closest('[data-input]');
    if (el) runAction(el.dataset.input, el.dataset, el, e);
  });
  for (const ev of ['pointerdown', 'keydown', 'scroll']) addEventListener(ev, () => { lastActive = Date.now(); }, { passive: true, capture: true });
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  addEventListener('hashchange', onRoute);
  addEventListener('online', () => ctx.rerender());
  addEventListener('offline', () => ctx.rerender());
  setInterval(() => {
    if (ctx.session && !ctx.session.keep && Date.now() - lastActive > IDLE_MIN * 60000) logout(`Por segurança, você saiu depois de ${IDLE_MIN} minutos sem uso.`);
  }, 60000);
}

const IS_LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

/** Espera a plataforma injetar window.claude (pode demorar alguns instantes). */
async function waitPlatform(ms = 8000) {
  const t0 = Date.now();
  while (!window.claude && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 100));
}

let accounts = null;

function consentScreen(store) {
  gate(`<p class="lead">Antes de começar</p>
    <form class="form" id="onb" novalidate><label class="field"><span>Como você quer ser identificada nos registros?</span><input name="name" autocomplete="name" value="${esc(store.prefs().name)}" required></label>
    <label class="check"><input type="checkbox" name="ok" required><span>Entendo que vou registrar dados de saúde de pacientes e que devo ter o consentimento deles ou de seus responsáveis (LGPD).</span></label>
    <p class="err" hidden></p><button class="btn primary xl block">Começar</button></form>`);
  return new Promise((resolve) => {
    const f = $('#onb');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = f.elements.name.value.trim();
      const err = f.querySelector('.err');
      if (!name || !f.elements.ok.checked) { err.textContent = 'Informe seu nome e marque a caixa de confirmação.'; err.hidden = false; return; }
      try { await store.savePrefs({ name, consentAt: new Date().toISOString() }); resolve(); }
      catch (x) { err.textContent = friendlyError(x); err.hidden = false; }
    });
  });
}

async function boot(notice = '') {
  gate(`<p class="lead">Abrindo o CareLife…</p><div class="spinner" aria-hidden="true"></div>`);
  bindEvents();
  if (!cryptoAvailable()) { gate('<p class="lead">Este navegador é antigo demais para proteger os dados com segurança.</p><p>Atualize o navegador (Chrome, Safari, Edge ou Firefox) e abra o CareLife de novo.</p>'); return; }
  let platform;
  try {
    if (IS_LOCAL && !window.claude) platform = await new LocalPlatform().init();
    else { await waitPlatform(); platform = await new ClaudePlatform().init(); }
  } catch (e) {
    console.warn(e);
    gate(`<p class="lead">Para proteger os dados dos pacientes, o CareLife só abre para pessoas convidadas.</p>
      <p class="muted">Abra o link do convite neste navegador, conectada à conta Claude que recebeu o convite. Se o problema continuar, fale com a Londero Company.</p>
      <button class="btn primary lg block" id="retry">Tentar novamente</button>`);
    $('#retry').addEventListener('click', () => boot());
    return;
  }
  if (IS_LOCAL && !window.claude) document.body.dataset.env = 'dev';
  accounts = new Accounts(platform);

  try {
    if (!(await accounts.hasAdmin())) {
      if (!accounts.isOwner) { gate('<p class="lead">O CareLife ainda está sendo configurado.</p><p class="muted">Fale com a Londero Company para receber seu acesso.</p>'); return; }
      await adminSetupScreen(accounts);
      toast('Administrador criado. Entre para cadastrar as cuidadoras.', 'ok', 5000);
      return enterAdmin();
    }

    let session = recallSession(platform.uid);
    if (session) {
      const msg = await accounts.checkSession(session);
      if (msg) { forgetSession(); session = null; notice = msg; }
    }
    while (!session) {
      const s = await loginScreen(accounts, { notice });
      if (s.role === 'admin-request') { if (await enterAdmin()) return; notice = ''; continue; }
      session = s;
    }
    if (session.mustChange) {
      await firstAccessScreen(accounts, session);
      toast('Senha criada. Seja bem-vinda!', 'ok', 4000);
    }
    await rememberSession(session, platform.uid);
    await startApp(session, platform);
  } catch (e) {
    console.error(e);
    gate(`<p class="lead">Não foi possível abrir o CareLife.</p><p class="muted">${esc(friendlyError(e))}</p><button class="btn primary lg block" id="retry">Tentar novamente</button>`);
    $('#retry').addEventListener('click', () => boot());
  }
}

/** Área administrativa: exige ser a conta dona (verificado no banco) + senha do administrador. */
async function enterAdmin() {
  if (!accounts.isOwner) {
    gate('<p class="lead">Área restrita</p><p>Esta conta não tem permissão de administrador.</p><button class="btn primary lg block" id="back">Voltar</button>');
    await new Promise((r) => $('#back').addEventListener('click', r));
    return false;
  }
  const admin = await adminLoginScreen(accounts);
  if (!admin) return false;
  ctx.session = { role: 'admin', keep: false };
  adminPanel(accounts, admin, { onLogout: () => { admin.privateKey = null; ctx.session = null; location.hash = ''; boot(); } });
  return true;
}

async function startApp(session, platform) {
  gate(`<p class="lead">Abrindo seus registros com segurança…</p><div class="spinner" aria-hidden="true"></div>`);
  let base;
  if (IS_LOCAL && !window.claude) {
    const { LocalDevAdapter } = await import('./data/adapter-local.js');
    base = new LocalDevAdapter(session.id);
  } else base = new ClaudeAdapter(accounts.vaultRoot(session.id), session.id);
  const adapter = new EncryptedAdapter(base, await importDataKey(session.dataKey));
  session.dataKey = null; // a chave fica só dentro do cofre, não exportável
  const store = new Store(adapter);
  store.userName = session.name;
  ctx.session = session;
  ctx.store = store;
  ctx.ui = {};
  await store.init();
  if (store.errors.length && !store.loaded.size) throw store.errors[0];
  if (store.stale) toast('A conexão está lenta. Os dados podem demorar a aparecer.', 'info', 6000);
  if (store.loaded.has('settings') && !store.prefs().consentAt) await consentScreen(store);
  renderShell();
  ctx.route = parseRoute();
  store.on(() => ctx.rerender({ soft: true }));
  ctx.rerender();
  lastActive = Date.now();
  startReminders();
  if (!IS_LOCAL || window.claude) offerLegacy(platform, store).catch((e) => console.warn('migração', e));
}

/** Dados da versão 1.0 (antes do login com senha) ficavam sem cifra: oferece trazê-los para o cofre. */
async function offerLegacy(platform, store) {
  const legacy = new ClaudeAdapter(`data/users/${platform.uid}/lists`, platform.uid);
  legacy.db = platform.db;
  const pats = await legacy.all('patients');
  if (!pats.length) return;
  if (!(await confirmBox(`Encontramos ${pats.length} paciente(s) registrados na versão anterior do CareLife neste acesso. Trazer esses registros para a sua conta protegida?`, { title: 'Registros anteriores', ok: 'Trazer registros', detail: 'Eles passam a ser cifrados com a sua senha e a cópia antiga é apagada.' }))) return;
  let n = 0;
  for (const col of Object.keys(COLLECTIONS)) {
    if (col === 'settings') continue;
    for (const d of await legacy.all(col)) { await store.a.put(col, d.id, d); await legacy.remove(col, d.id); n++; }
  }
  await store.audit('migrou', 'backup', '', '', `${n} registros da versão anterior`);
  toast(`${n} registros trazidos para a sua conta.`, 'ok', 5000);
}

function logout(notice = '') {
  ctx.store?.close();
  ctx.store = null;
  ctx.session = null;
  forgetSession();
  $('#layer').innerHTML = '';
  $('#reminders').innerHTML = '';
  history.replaceState(null, '', location.pathname + location.search);
  boot(notice);
}

on('logout', async () => {
  if (await confirmBox('Sair do CareLife neste aparelho?', { ok: 'Sair', detail: 'Para entrar de novo, use seu e-mail e sua senha.' })) logout();
});

on('pass-change', () => {
  const s = ctx.session;
  openForm({
    title: 'Trocar minha senha',
    fields: [
      { k: 'cur', label: 'Senha atual', type: 'password', req: true, full: true },
      { k: 'p1', label: 'Nova senha (mínimo 8 caracteres)', type: 'password', req: true },
      { k: 'p2', label: 'Repita a nova senha', type: 'password', req: true },
    ],
    saveLabel: 'Trocar senha',
    onSave: async (v) => {
      if (!(await accounts.verify(s, v.cur))) throw new Error('A senha atual está incorreta.');
      if (v.p1 !== v.p2) throw new Error('As duas senhas novas estão diferentes.');
      const own = await accounts.p.get(accounts.ownPath(s.id));
      const key = await openPack(v.cur, own.pack);
      await accounts.changePassword({ ...s, dataKey: key }, v.p1);
      toast('Senha trocada.', 'ok');
    },
  });
});

boot();
