// Painel administrativo (Londero Company). Só abre para a conta dona do CareLife + senha do
// administrador; o banco recusa gravações de qualquer outra conta (regra no servidor).
import { esc, fmtDateTime, fmtDate } from '../core/util.js';
import { icon, brand } from '../ui/icons.js';
import { openForm, confirmBox, toast, sheet, copyText, friendlyError } from '../ui/kit.js';
import { STATUS_LABEL } from '../auth/accounts.js';

const $ = (s) => document.querySelector(s);
const BADGE = { ativo: 'st-done', pendente: 'st-pending', desativado: 'st-late', bloqueado: 'st-missed' };

export function adminPanel(accounts, admin, { onLogout }) {
  let users = [];
  let q = '';
  let filter = '';
  $('#app').className = 'admin-app';
  $('#app').innerHTML = `
    <header class="admin-top">${brand(32)}<span class="admin-tag">${icon('shield')} Painel administrativo</span><span class="grow"></span>
      <span class="muted small">${esc(admin.email)}</span><button class="btn ghost" id="adm-out">${icon('logout')} Sair</button></header>
    <main class="admin-main" id="adm-main" tabindex="-1"><div class="spinner"></div></main>
    <footer class="foot">Powered by Londero Company</footer>`;
  $('#adm-out').addEventListener('click', onLogout);

  const load = async () => { users = await accounts.listUsers(); draw(); };

  function draw() {
    const counts = Object.fromEntries(Object.keys(STATUS_LABEL).map((k) => [k, users.filter((u) => u.status === k).length]));
    const list = users.filter((u) => (!filter || u.status === filter) && (!q || (u.name + ' ' + u.email).toLowerCase().includes(q.toLowerCase())));
    $('#adm-main').innerHTML = `
      <header class="page-head"><div><h1>Cuidadoras</h1><p class="muted">Crie e controle quem pode entrar no CareLife. Não existe cadastro público.</p></div>
        <button class="btn primary lg" data-a="new">${icon('plus')} Nova cuidadora</button></header>
      <section class="kpis">${Object.entries(STATUS_LABEL).map(([k, l]) => `<button class="kpi ${filter === k ? 'on' : ''}" data-a="filter" data-k="${k}"><span>${l}</span><b>${counts[k]}</b></button>`).join('')}</section>
      <div class="search">${icon('search')}<input type="search" id="adm-q" placeholder="Pesquisar por nome ou e-mail" value="${esc(q)}"></div>
      ${filter ? `<p><button class="btn ghost sm" data-a="filter" data-k="">Mostrar todas</button></p>` : ''}
      ${list.length ? `<ul class="fin-list">${list.map((u) => `<li><div class="fin-main"><strong>${esc(u.name)}</strong>
          <span>${esc(u.email)}${u.phone ? ` · ${esc(u.phone)}` : ''}</span>
          <span>Criada em ${fmtDate(u.createdAt.slice(0, 10))} · Último acesso: ${u.lastAccess ? fmtDateTime(u.lastAccess) : 'nunca entrou'}</span>
          <span class="badge ${BADGE[u.status]}">${STATUS_LABEL[u.status]}</span></div>
        <div class="fin-acts">
          <button class="btn ghost" data-a="edit" data-id="${u.id}">${icon('edit')} Editar</button>
          <button class="btn ghost" data-a="reset" data-id="${u.id}">${icon('key')} Nova senha temporária</button>
          ${u.adminStatus === 'ativo' ? `<button class="btn ghost" data-a="status" data-s="desativado" data-id="${u.id}">Desativar</button><button class="btn danger-ghost" data-a="status" data-s="bloqueado" data-id="${u.id}">Bloquear</button>`
            : `<button class="btn primary" data-a="status" data-s="ativo" data-id="${u.id}">${icon('check')} Reativar</button>`}
        </div></li>`).join('')}</ul>` : `<div class="empty">${icon('users')}<h3>${users.length ? 'Nenhuma cuidadora com estes filtros' : 'Nenhuma cuidadora cadastrada'}</h3><p>Use "Nova cuidadora" para criar o primeiro acesso.</p></div>`}
      <section class="card"><h2>${icon('shield')} Como funciona a segurança</h2>
        <ul class="plain">
          <li>Cada cuidadora entra com o próprio e-mail e senha. Na primeira vez, ela usa a senha temporária e cria uma senha só dela.</li>
          <li>Os dados de cada cuidadora ficam no espaço privado da conta dela e são cifrados com a chave dela. Nem o administrador lê pacientes ou registros.</li>
          <li>Somente esta conta grava o cadastro de acessos: o banco de dados recusa qualquer outra.</li>
          <li>"Nova senha temporária" não apaga nada: a cuidadora entra com a nova senha e continua com os mesmos registros.</li>
          <li>Para abrir o CareLife, a cuidadora também precisa ser convidada no botão <b>Compartilhar</b> desta página, com acesso de quem pode interagir. Para cortar o acesso de vez, além de bloquear aqui, remova o convite.</li>
        </ul>
        <claude-share></claude-share></section>`;
    const qi = $('#adm-q');
    qi.addEventListener('input', () => { q = qi.value; const pos = qi.selectionStart; draw(); const n = $('#adm-q'); n.focus(); n.setSelectionRange(pos, pos); });
  }

  $('#adm-main').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const u = users.find((x) => x.id === b.dataset.id);
    try {
      if (b.dataset.a === 'filter') { filter = b.dataset.k; draw(); }
      if (b.dataset.a === 'new') newUser();
      if (b.dataset.a === 'edit') editUser(u);
      if (b.dataset.a === 'reset') {
        if (!(await confirmBox(`Gerar uma nova senha temporária para ${u.name}?`, { detail: 'A senha atual dela deixa de funcionar. Os dados dela são mantidos. Ao entrar, ela cria uma senha nova.', ok: 'Gerar senha' }))) return;
        const temp = await accounts.resetPassword(admin, u.id);
        await load();
        showTemp(u.name, u.email, temp, false);
      }
      if (b.dataset.a === 'status') {
        const s = b.dataset.s;
        const msg = { ativo: `Reativar o acesso de ${u.name}?`, desativado: `Desativar o acesso de ${u.name}?`, bloqueado: `Bloquear o acesso de ${u.name}?` }[s];
        const detail = s === 'ativo' ? 'Ela poderá entrar novamente com a senha dela.' : 'Ela não conseguirá mais entrar, nem em aparelhos onde estava conectada. Os dados dela ficam guardados.';
        if (!(await confirmBox(msg, { detail, danger: s === 'bloqueado', ok: s === 'ativo' ? 'Reativar' : s === 'bloqueado' ? 'Bloquear' : 'Desativar' }))) return;
        await accounts.updateUser(u.id, { status: s });
        await load();
        toast({ ativo: 'Acesso reativado.', desativado: 'Acesso desativado.', bloqueado: 'Acesso bloqueado.' }[s], 'ok');
      }
    } catch (x) { toast(friendlyError(x), 'error'); }
  });

  function newUser() {
    openForm({
      title: 'Nova cuidadora',
      intro: '<p class="note">O CareLife gera uma senha temporária. No primeiro acesso, a cuidadora cria a senha dela.</p>',
      fields: [
        { k: 'name', label: 'Nome completo', req: true, full: true },
        { k: 'email', label: 'E-mail', type: 'email', req: true },
        { k: 'phone', label: 'Telefone (opcional)', type: 'tel' },
      ],
      saveLabel: 'Criar acesso',
      onSave: async (v) => {
        const r = await accounts.createUser(admin, v);
        await load();
        setTimeout(() => showTemp(v.name, v.email, r.temp, true), 200);
      },
    });
  }

  function editUser(u) {
    openForm({
      title: `Editar · ${u.name}`,
      fields: [
        { k: 'name', label: 'Nome completo', req: true, full: true },
        { k: 'email', label: 'E-mail de acesso', type: 'email', req: true, hint: 'Só o administrador pode trocar o e-mail. O e-mail antigo deixa de funcionar.' },
        { k: 'phone', label: 'Telefone', type: 'tel' },
      ],
      values: u,
      onSave: async (v) => {
        if (v.email.toLowerCase() !== u.email && !(await confirmBox(`Trocar o e-mail de acesso de ${u.email} para ${v.email}?`, { ok: 'Trocar e-mail' }))) throw new Error('Troca de e-mail cancelada.');
        await accounts.updateUser(u.id, { name: v.name, email: v.email, phone: v.phone });
        await load();
        toast('Dados salvos.', 'ok');
      },
    });
  }

  function showTemp(name, email, temp, isNew) {
    const msg = `Olá, ${name.split(' ')[0]}! ${isNew ? 'Seu acesso ao CareLife foi criado.' : 'Sua senha do CareLife foi redefinida.'}\nE-mail: ${email}\nSenha temporária: ${temp}\nAo entrar, o CareLife vai pedir para você criar uma senha nova.`;
    const sh = sheet({
      title: isNew ? 'Acesso criado' : 'Nova senha temporária',
      body: `<p>Entregue a senha temporária para <b>${esc(name)}</b> por um canal seguro (pessoalmente ou mensagem direta).</p>
        <p class="temp-pass" aria-label="Senha temporária">${esc(temp)}</p>
        <p class="note">${icon('alert')} Esta senha aparece só agora. Ela não fica guardada: se perder, gere outra.</p>
        <p class="muted small">Lembre-se de convidar ${esc(email)} no botão Compartilhar da página, se ainda não convidou.</p>`,
      foot: `<button class="btn ghost" data-k="copy">${icon('copy')} Copiar mensagem</button><button class="btn primary" data-close>Pronto</button>`,
    });
    sh.el.querySelector('[data-k="copy"]').addEventListener('click', () => copyText(msg));
  }

  load().catch((x) => { $('#adm-main').innerHTML = `<div class="empty">${icon('alert')}<h3>Não foi possível carregar</h3><p>${esc(friendlyError(x))}</p></div>`; });
}
