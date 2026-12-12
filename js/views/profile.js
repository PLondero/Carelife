// Perfil da cuidadora: dados, lembretes, backup, instalação, privacidade e auditoria.
import { ctx, on } from '../core/ctx.js';
import { esc, ymd, fmtDateTime } from '../core/util.js';
import { icon, logoMark } from '../ui/icons.js';
import { openForm, toast, friendlyError, confirmBox, sheet } from '../ui/kit.js';
import { notifPermission, requestNotif } from '../core/reminders.js';

const S = () => ctx.store;
export const APP_VERSION = '1.1.0';

const ACTION_LABEL = { billing: 'valor combinado', charges: 'cobrança', payments: 'recebimento', expenses: 'despesa', settings: 'configurações', patients: 'paciente', doctors: 'médico', contacts: 'contato', care: 'cuidado especial', routines: 'rotina', meds: 'medicamento', appts: 'compromisso', reports: 'relatório', attachments: 'anexo', vitals: 'sinal vital', backup: 'backup' };

export function renderProfile() {
  const s = S();
  const p = s.prefs();
  const notif = notifPermission();
  const audit = s.all('audit').flatMap((m) => m.entries || []).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40);
  const pats = Object.fromEntries(s.all('patients').map((x) => [x.id, x.name]));
  const se = ctx.session || {};
  return `<header class="page-head"><div><h1>Configurações</h1></div></header>
  <div class="two-col">
    <section class="card"><div class="card-head"><h2>${icon('user')} Sua conta</h2><button class="btn ghost sm" data-act="prefs-edit">${icon('edit')} Editar</button></div>
      <dl class="kvs"><div class="kv"><dt>Nome</dt><dd>${esc(p.name || 'Não informado')}</dd></div><div class="kv"><dt>E-mail de acesso</dt><dd>${esc(se.email || '')}</dd></div><div class="kv"><dt>Função</dt><dd>${esc(p.role)}</dd></div></dl>
      <p class="hint">Seu nome aparece como responsável em cada administração e relatório. Para trocar o e-mail de acesso, fale com a Londero Company.</p>
      <div class="row-btns"><button class="btn ghost" data-act="pass-change">${icon('key')} Trocar minha senha</button><button class="btn ghost" data-act="logout">${icon('logout')} Sair</button></div></section>
    <section class="card"><div class="card-head"><h2>${icon('bell')} Lembretes e alertas</h2><button class="btn ghost sm" data-act="prefs-edit">${icon('edit')} Ajustar</button></div>
      <dl class="kvs"><div class="kv"><dt>Aviso antecipado</dt><dd>${p.remindBefore} min antes</dd></div><div class="kv"><dt>Considerar atrasado após</dt><dd>${p.lateAfter} min</dd></div>
      <div class="kv"><dt>Cobrar relatório a partir de</dt><dd>${esc(p.reportHour)}</dd></div><div class="kv"><dt>Som</dt><dd>${p.sound ? 'Ligado' : 'Desligado'}</dd></div>
      <div class="kv"><dt>Notificações do navegador</dt><dd>${{ granted: 'Permitidas', denied: 'Bloqueadas', default: 'Não solicitadas', unsupported: 'Não disponíveis nesta janela' }[notif]}</dd></div></dl>
      ${notif === 'default' ? `<button class="btn primary sm" data-act="notif-ask">${icon('bell')} Permitir notificações</button>` : ''}
      <p class="hint">Com o CareLife aberto (mesmo em outra aba), os lembretes aparecem na tela com som. Notificações com o app totalmente fechado dependem da hospedagem própria (fase 2).</p></section>
  </div>
  <div class="two-col">
    <section class="card"><h2>${icon('shield')} Backup e seus dados</h2>
      <p class="muted">Os dados ficam no banco de dados da sua conta, sincronizados entre aparelhos. Faça também um backup periódico em arquivo.</p>
      <div class="row-btns"><button class="btn primary" data-act="backup-export">${icon('download')} Baixar backup completo</button>
      <label class="btn ghost file-btn">${icon('upload')} Restaurar backup<input type="file" accept="application/json,.json" data-change="backup-import"></label></div>
      ${p.lastBackup ? `<p class="hint">Último backup: ${esc(fmtDateTime(p.lastBackup))}</p>` : '<p class="hint">Nenhum backup baixado ainda.</p>'}</section>
    <section class="card"><h2>${icon('lock')} Privacidade e segurança</h2>
      <ul class="bullets"><li>Entrada com seu e-mail e senha, liberados pela Londero Company. Sua senha não fica guardada em lugar nenhum.</li>
      <li>Seus pacientes, registros, finanças e anexos são cifrados com a sua chave e ficam na sua área privada: nem o administrador nem outras cuidadoras conseguem lê-los.</li>
      <li>Alterações importantes ficam registradas na trilha de auditoria abaixo.</li><li>Exportação e exclusão definitiva por paciente (direitos da LGPD) no perfil de cada paciente.</li>
      <li>Em aparelho compartilhado, não marque "Manter conectada" e toque em <b>Sair</b> ao terminar.</li></ul>
      <button class="btn ghost sm" data-act="privacy-info">${icon('info')} Como seus dados são tratados</button></section>
  </div>
  <section class="card"><h2>${icon('heart')} Instalar na tela inicial</h2>
    <div class="install">
      <div><h3>iPhone (Safari)</h3><ol><li>Abra o CareLife no Safari.</li><li>Toque em Compartilhar (quadrado com seta).</li><li>Escolha "Adicionar à Tela de Início" e confirme.</li></ol></div>
      <div><h3>Android (Chrome)</h3><ol><li>Abra o CareLife no Chrome.</li><li>Toque no menu ⋮.</li><li>Escolha "Adicionar à tela inicial" ou "Instalar app".</li></ol></div>
      <div><h3>Computador</h3><ol><li>No Chrome ou Edge, use o ícone de instalar na barra de endereço, ou</li><li>adicione aos favoritos para acesso rápido.</li></ol></div>
    </div>
    <p class="hint">O atalho abre o CareLife diretamente. O navegador precisa estar conectado à conta Claude pela qual você recebeu o convite.</p></section>
  <section class="card"><h2>${icon('history')} Trilha de auditoria</h2>
    ${audit.length ? `<ul class="audit">${audit.map((e) => `<li><time>${esc(fmtDateTime(e.at))}</time><span>${esc(e.action)} ${esc(ACTION_LABEL[e.entity] || e.entity)}${e.summary ? `: ${esc(e.summary)}` : ''}${e.patientId && pats[e.patientId] ? ` · ${esc(pats[e.patientId])}` : ''}</span></li>`).join('')}</ul>` : '<p class="muted">Nenhuma alteração registrada ainda.</p>'}</section>
  <footer class="about">${logoMark(28)}<div><strong>CareLife</strong> <span>versão ${APP_VERSION}</span><small>Powered by Londero Company</small></div></footer>`;
}

on('prefs-edit', () => {
  const p = S().prefs();
  openForm({
    title: 'Perfil e lembretes',
    values: { ...p, lateAfter: String(p.lateAfter), remindBefore: String(p.remindBefore) },
    fields: [
      { k: 'name', label: 'Seu nome', req: true },
      { k: 'role', label: 'Função', ph: 'Cuidadora, técnica de enfermagem…' },
      { k: 'remindBefore', label: 'Avisar antes do horário', type: 'select', options: [['0', 'No horário'], ['5', '5 minutos antes'], ['10', '10 minutos antes'], ['15', '15 minutos antes'], ['30', '30 minutos antes']] },
      { k: 'lateAfter', label: 'Considerar atrasado após', type: 'select', options: [['15', '15 minutos'], ['30', '30 minutos'], ['45', '45 minutos'], ['60', '1 hora']] },
      { k: 'reportHour', label: 'Lembrar do relatório a partir de', type: 'time' },
      { k: 'sound', label: 'Tocar som nos lembretes', type: 'checkbox', full: true },
    ],
    onSave: async (v) => { await S().savePrefs({ ...v, lateAfter: Number(v.lateAfter), remindBefore: Number(v.remindBefore) }); toast('Preferências salvas.', 'ok'); },
  });
});

on('notif-ask', async () => { await requestNotif(); ctx.rerender(); });

on('backup-export', async () => {
  try {
    const dump = await S().exportAll();
    await S().saveFile(`carelife-backup-${ymd()}.json`, JSON.stringify(dump));
    await S().savePrefs({ lastBackup: new Date().toISOString() });
    await S().audit('exportou', 'backup', '', '', 'backup completo');
    toast('Backup gerado.', 'ok');
  } catch (e) { if (e?.code !== 'declined') toast(friendlyError(e), 'error'); }
});

on('backup-import', async (ds, el) => {
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  let dump;
  try { dump = JSON.parse(await file.text()); } catch { toast('Arquivo inválido.', 'error'); return; }
  const n = Object.values(dump?.collections || {}).reduce((a, d) => a + (d?.length || 0), 0);
  if (!(await confirmBox(`Restaurar ${n} registros deste backup? Registros com o mesmo identificador serão substituídos pela versão do backup.`, { ok: 'Restaurar' }))) return;
  const t = sheet({ title: 'Restaurando backup', cls: 'small', body: '<p class="lead" data-prog>Preparando…</p>' });
  try {
    const total = await S().importAll(dump, (i, all) => { t.el.querySelector('[data-prog]').textContent = `${i} de ${all} registros…`; });
    t.close();
    toast(`${total} registros restaurados.`, 'ok');
  } catch (e) { t.close(); toast(friendlyError(e), 'error'); }
});

on('privacy-info', () => sheet({
  title: 'Tratamento de dados (LGPD)', cls: 'wide',
  body: `<div class="prose">
  <p><b>Finalidade.</b> O CareLife registra informações pessoais e de saúde de pacientes exclusivamente para organizar e documentar os cuidados prestados pela cuidadora.</p>
  <p><b>Base legal.</b> Dados de saúde são dados pessoais sensíveis (art. 11 da LGPD). Use o CareLife com o consentimento do paciente ou do responsável legal, ou para a tutela da saúde.</p>
  <p><b>Onde ficam.</b> No banco de dados do CareLife, em área privada da sua conta, cifrados (AES-256) com uma chave que só se abre com a sua senha. Transmissão por HTTPS. Anexos e fotos também são cifrados antes do envio.</p>
  <p><b>Quem acessa.</b> Apenas você, depois de entrar com seu e-mail e senha. O administrador controla quem pode entrar, mas não lê seus pacientes nem seus registros. Cada cuidadora tem sua área separada.</p>
  <p><b>Direitos do titular.</b> Acesso e portabilidade: "Exportar dados" no perfil do paciente. Correção: edite o cadastro. Eliminação: "Excluir definitivamente" apaga o paciente, seus registros e arquivos.</p>
  <p><b>Boas práticas.</b> Mantenha seu aparelho com bloqueio de tela, não compartilhe sua conta, baixe backups periódicos e guarde-os em local seguro, pois contêm dados sensíveis.</p>
  <p><b>Limites.</b> O CareLife não faz diagnósticos, não recomenda medicamentos nem altera doses, e não substitui os serviços de emergência (SAMU 192).</p></div>`,
}));
