// Telas de entrada: login, primeiro acesso, esqueci minha senha e configuração do administrador.
// Não existe cadastro público: só o administrador cria acessos.
import { esc } from '../core/util.js';
import { icon, logoMark } from '../ui/icons.js';
import { MIN_PASS } from '../auth/accounts.js';
import { b64, unb64 } from '../auth/crypto.js';

const $ = (s) => document.querySelector(s);
const SKEY = 'carelife-session';

export function gate(html, cls = '') {
  $('#app').className = '';
  $('#app').innerHTML = `<div class="gate ${cls}"><div class="gate-card">${logoMark(72)}<h1>CareLife</h1>${html}<p class="powered">Powered by Londero Company</p></div></div>`;
}

const pass = (name, label, auto) => `<label class="field"><span>${label}</span><span class="pass"><input name="${name}" type="password" autocomplete="${auto}" required><button type="button" class="pass-eye" data-eye aria-label="Mostrar senha" aria-pressed="false">${icon('eye')}<span>Mostrar</span></button></span></label>`;

function wireEyes(root) {
  root.querySelectorAll('[data-eye]').forEach((b) => b.addEventListener('click', () => {
    const i = b.previousElementSibling;
    const show = i.type === 'password';
    i.type = show ? 'text' : 'password';
    b.setAttribute('aria-pressed', String(show));
    b.setAttribute('aria-label', show ? 'Esconder senha' : 'Mostrar senha');
    b.querySelector('span').textContent = show ? 'Esconder' : 'Mostrar';
  }));
}

function formFlow(id, handler) {
  const f = $('#' + id);
  wireEyes(f);
  const err = f.querySelector('.err');
  const btn = f.querySelector('button[type=submit]');
  const label = btn.textContent;
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    btn.disabled = true; btn.textContent = 'Aguarde…';
    try { await handler(f, (m) => { err.textContent = m; err.hidden = false; }); }
    catch (x) { err.textContent = x?.message || 'Não foi possível entrar. Tente novamente.'; err.hidden = false; }
    finally { if (document.body.contains(btn)) { btn.disabled = false; btn.textContent = label; } }
  });
  requestAnimationFrame(() => f.querySelector('input')?.focus());
  return f;
}

/** Tela de login da cuidadora. resolve(session) */
export function loginScreen(accounts, { notice = '' } = {}) {
  return new Promise((resolve) => {
    gate(`<p class="lead">Bem-vinda ao CareLife!</p>
      ${notice ? `<p class="note">${esc(notice)}</p>` : ''}
      <form class="form" id="login" novalidate>
        <label class="field"><span>Seu e-mail</span><input name="email" type="email" inputmode="email" autocomplete="username" required></label>
        ${pass('password', 'Sua senha', 'current-password')}
        <label class="check"><input type="checkbox" name="keep"><span>Manter conectada neste aparelho</span></label>
        <p class="err" role="alert" hidden></p>
        <button type="submit" class="btn primary xl block">Entrar</button>
      </form>
      <div class="gate-links"><button class="link" id="forgot">Esqueci minha senha</button><button class="link small" id="as-admin">Entrar como administrador</button></div>`);
    formFlow('login', async (f, fail) => {
      const email = f.elements.email.value.trim(), password = f.elements.password.value;
      if (!email && !password) return fail('Preencha seu e-mail e sua senha.');
      if (!email) return fail('Você esqueceu de preencher seu e-mail.');
      if (!password) return fail('Você esqueceu de preencher sua senha.');
      resolve(await accounts.login(email, password, f.elements.keep.checked));
    });
    $('#forgot').addEventListener('click', () => forgotScreen(accounts).then(() => loginScreen(accounts).then(resolve)));
    $('#as-admin').addEventListener('click', () => resolve({ role: 'admin-request' }));
  });
}

async function forgotScreen(accounts) {
  const adm = { contact: accounts.contact };
  return new Promise((resolve) => {
    gate(`<p class="lead">Esqueceu sua senha?</p>
      <p>Sem problema. Por segurança, só a <b>Londero Company</b> pode liberar uma nova senha para você.</p>
      <ol class="steps"><li>Fale com a Londero Company${adm?.contact ? ` pelo contato <b>${esc(adm.contact)}</b>` : ''}.</li><li>Você vai receber uma <b>senha temporária</b>.</li><li>Entre com ela: o CareLife vai pedir para você criar uma senha nova.</li></ol>
      <p class="muted">Seus pacientes e registros continuam guardados. Ninguém, nem a Londero Company, consegue ver a sua senha.</p>
      <button class="btn primary lg block" id="back">Voltar para o login</button>`);
    $('#back').addEventListener('click', resolve);
  });
}

/** Primeiro acesso (ou senha temporária): cria a senha definitiva. */
export function firstAccessScreen(accounts, session) {
  return new Promise((resolve) => {
    gate(`<p class="lead">Olá, ${esc(session.name.split(' ')[0])}! Vamos criar a sua senha.</p>
      <p class="muted">Você entrou com uma senha temporária. Crie agora uma senha só sua, com pelo menos ${MIN_PASS} caracteres. Ela não fica visível para ninguém.</p>
      <form class="form" id="first" novalidate>
        ${pass('p1', 'Nova senha', 'new-password')}
        ${pass('p2', 'Repita a nova senha', 'new-password')}
        <p class="err" role="alert" hidden></p>
        <button type="submit" class="btn primary xl block">Salvar senha e entrar</button>
      </form>`);
    formFlow('first', async (f, fail) => {
      const a = f.elements.p1.value, b = f.elements.p2.value;
      if (a.length < MIN_PASS) return fail(`A senha precisa ter pelo menos ${MIN_PASS} caracteres.`);
      if (a !== b) return fail('As duas senhas estão diferentes. Digite de novo.');
      if (/^(.)\1+$/.test(a) || /^(12345678|87654321|senha123|password)/i.test(a)) return fail('Essa senha é fácil de adivinhar. Escolha outra.');
      await accounts.changePassword(session, a);
      resolve();
    });
  });
}

/** Configuração inicial: aparece uma única vez, enquanto não existe administrador. Exige o SETUP_CODE. */
export function adminSetupScreen(accounts) {
  return new Promise((resolve) => {
    gate(`<p class="lead">Configuração inicial do administrador</p>
      <p class="muted">Este passo aparece uma única vez. Ele pede o código de configuração (SETUP_CODE) cadastrado no Cloudflare, para que só a dona do CareLife consiga criar o administrador. O administrador cria e controla os acessos das cuidadoras. A senha não fica guardada em lugar nenhum: se for esquecida, o acesso administrativo não pode ser recuperado.</p>
      <form class="form" id="setup" novalidate>
        <label class="field"><span>Código de configuração</span><input name="code" type="password" autocomplete="off" required></label>
        <label class="field"><span>Nome</span><input name="name" value="Londero Company" required></label>
        <label class="field"><span>E-mail do administrador</span><input name="email" type="email" autocomplete="username" required></label>
        <label class="field"><span>Contato para as cuidadoras (telefone ou e-mail)</span><input name="contact" placeholder="Aparece em &quot;Esqueci minha senha&quot;"></label>
        ${pass('p1', 'Senha do administrador (mínimo 10 caracteres)', 'new-password')}
        ${pass('p2', 'Repita a senha', 'new-password')}
        <p class="err" role="alert" hidden></p>
        <button type="submit" class="btn primary xl block">Criar administrador</button>
      </form>`);
    formFlow('setup', async (f, fail) => {
      const v = (k) => f.elements[k].value.trim();
      if (!v('code')) return fail('Informe o código de configuração.');
      if (!v('name') || !v('email')) return fail('Preencha nome e e-mail.');
      if (f.elements.p1.value !== f.elements.p2.value) return fail('As duas senhas estão diferentes.');
      await accounts.setupAdmin({ code: v('code'), name: v('name'), email: v('email'), contact: v('contact'), password: f.elements.p1.value });
      resolve();
    });
  });
}

export function adminLoginScreen(accounts) {
  return new Promise((resolve) => {
    gate(`<p class="lead">Área do administrador</p>
      <form class="form" id="adm" novalidate>
        <label class="field"><span>E-mail do administrador</span><input name="email" type="email" autocomplete="username" required></label>
        ${pass('password', 'Senha', 'current-password')}
        <p class="err" role="alert" hidden></p>
        <button type="submit" class="btn primary xl block">Entrar</button>
      </form>
      <div class="gate-links"><button class="link" id="back">Voltar para o login das cuidadoras</button></div>`, 'admin');
    formFlow('adm', async (f, fail) => {
      const email = f.elements.email.value.trim(), password = f.elements.password.value;
      if (!email) return fail('Você esqueceu de preencher o e-mail.');
      if (!password) return fail('Você esqueceu de preencher a senha.');
      resolve(await accounts.adminLogin(email, password));
    });
    $('#back').addEventListener('click', () => resolve(null));
  });
}

// ---------- sessão lembrada ----------
// Guarda a sessão: só nesta aba (padrão) ou neste aparelho por 30 dias ("Manter conectada").
// O servidor confere a sessão a cada pedido e a encerra se o acesso for bloqueado ou a senha redefinida.
export async function rememberSession(s) {
  const data = JSON.stringify({ id: s.id, name: s.name, email: s.email, nonce: s.nonce, key: b64(s.dataKey), token: s.token, exp: s.expires || Date.now() + (s.keep ? 30 * 864e5 : 12 * 36e5) });
  try { sessionStorage.setItem(SKEY, data); if (s.keep) localStorage.setItem(SKEY, data); else localStorage.removeItem(SKEY); } catch {}
}

export function recallSession() {
  let raw = null;
  try { raw = sessionStorage.getItem(SKEY) || localStorage.getItem(SKEY); } catch {}
  if (!raw) return null;
  try {
    const d = JSON.parse(raw);
    if (d.exp < Date.now() || !d.token) { forgetSession(); return null; }
    return { role: 'cuidadora', id: d.id, name: d.name, email: d.email, nonce: d.nonce, dataKey: unb64(d.key), token: d.token, expires: d.exp, mustChange: false, keep: !!localStorage.getItem(SKEY) };
  } catch { forgetSession(); return null; }
}

export function forgetSession() {
  try { sessionStorage.removeItem(SKEY); localStorage.removeItem(SKEY); } catch {}
}
