# CareLife — Arquitetura

Powered by Londero Company · versão 1.0.0

## Visão geral

Site com experiência de aplicativo (SPA), sem etapa de build: HTML, CSS e módulos JavaScript (ES modules) servidos como arquivos estáticos. Única dependência externa: jsPDF 2.5.1 (cdnjs), carregada só ao gerar PDF.

```
index.html            shell, meta PWA, carrega js/app.js
manifest.webmanifest  instalação (ícones, standalone)
sw.js                 cache da interface (ativo em hospedagem própria)
icons/                logo SVG + PNG 192/512/maskable/apple-touch
css/app.css           identidade visual, layout celular (barra inferior) e computador (barra lateral)
js/
  app.js              boot, autenticação, roteamento por hash, eventos delegados
  core/  ctx.js       contexto e registro de ações (data-act / data-change / data-input)
         util.js      datas locais, idade, escape, ids
         reminders.js lembretes em primeiro plano (tela, som, Notification API)
  data/  store.js     REPOSITÓRIO: cache, escrita, auditoria, versões, backup, exclusão
         adapter-claude.js  persistência no Claude Pages (db + user + assets + downloads)
         adapter-local.js   só para desenvolvimento em localhost
  domain/ schedule.js recorrência, agenda do dia, status (pendente/atrasado/feito/não feito)
          records.js  sinais vitais, campos do relatório, resumo automático
          pdf.js      geração de PDF
  ui/    icons.js, kit.js (folha modal, confirmação, formulário declarativo, toasts)
  views/ dashboard, patients, agenda, reports, emergency, profile, editors, items
```

A interface só fala com `Store`. O `Store` só fala com um **adaptador** que cumpre este contrato:

```
init() -> { userId }
subscribe(col, {since, field}, onDocs, onError) -> unsubscribe
query(col, field, from, to) -> docs[]
put(col, id, data) · merge(col, id, partial) · remove(col, id)
upload(blob) -> {id, url} · deleteFile(id) · fileUrl(id) · saveFile(name, data)
```

Migrar para uma VPS = escrever `adapter-rest.js` (API própria + PostgreSQL, por exemplo) com o mesmo contrato e trocar a escolha em `app.js > pickAdapter()`. Telas e regras não mudam.

## Dados (fase 1 — Claude Pages)

Tudo fica em `data/users/<id da conta>/lists/<coleção>/<doc>`: área privada da conta autenticada, inacessível até ao dono da página.

| Coleção | Documento | Conteúdo |
|---|---|---|
| patients | 1 por paciente | dados pessoais e médicos, `photoId`, `archived` |
| doctors | 1 por médico | `patientId`, especialidade, telefone, `primary` |
| contacts | 1 por contato | `patientId`, telefones, `first` (acionar primeiro) |
| care | 1 por orientação | `patientId`, categoria, texto, `priority` |
| routines | 1 por atividade | horário, recorrência (`daily/weekly/interval/once`), início/fim |
| meds | 1 por medicamento | dosagem, quantidade, via, `times[]`, recorrência, `doctorId` |
| appts | 1 por compromisso | tipo, data/hora, local, profissional, lembrete, situação |
| logs | 1 por paciente/dia | `items{chave: registro}` (administrações e atividades) + `vitals[]` |
| reports | 1 por paciente/dia | campos do relatório, relato livre, resumo, `version`, `history[]` |
| attachments | 1 por arquivo | `fileId` (assets), categoria, tipo |
| audit | 1 por mês | `entries[]` com quem, quando, ação, entidade |
| settings | `prefs` | nome da cuidadora, lembretes, consentimento, último backup |

Chave de registro do dia: `med:<medId>:<HH:MM>` ou `rt:<rotinaId>`. Cada registro guarda status, horário real (`at`), momento do registro (`recordedAt`), quem registrou (`by`, `byName`), motivo e observação.

Agrupar administrações e sinais vitais por dia mantém o banco longe do limite de 25 mil documentos (≈1 doc por paciente/dia). Em memória ficam os últimos 120 dias de `logs` e `reports`; consultas mais antigas vão ao banco (`fetchRange`).

## Segurança e LGPD

- Login obrigatório (conta Claude, HTTPS). Sem login, o app não abre.
- Área privada por usuário; outra cuidadora convidada tem sua própria área.
- Trilha de auditoria mensal; histórico de versões dos relatórios (últimas 30).
- Portabilidade: exportação JSON por paciente e backup completo; restauração de backup.
- Eliminação: exclusão definitiva em cascata (registros + arquivos), com confirmação digitando o nome.
- Nenhuma credencial no código. Nenhum dado de paciente em URL. Valores exibidos sempre escapados.

## Limitações conhecidas da hospedagem atual (Claude Pages)

- Service worker e Notification API são bloqueados na moldura protegida: os lembretes funcionam com o CareLife aberto (aviso na tela + som). Push com o app fechado exige hospedagem própria (fase 2; `sw.js` já está pronto).
- "Adicionar à tela inicial" cria um atalho para a página; o modo standalone completo depende da hospedagem própria.
- Ligações `tel:` e geolocalização podem ser recusadas pela moldura: a tela de emergência mostra o número em destaque e copia endereço + dados para envio.
- Anexos: o armazenamento de arquivos exige acesso de Editor (ou Contribuidor, conforme declarado) no artefato.

## Fase 2 (VPS) — caminho sugerido

1. API REST (Node/Fastify ou similar) + PostgreSQL, autenticação própria (e-mail + senha com hash forte, 2FA opcional).
2. Tabelas espelhando as coleções acima, com `owner_id` e tabela `patient_access(patient_id, user_id, role)` para compartilhamento e familiares.
3. `adapter-rest.js` implementando o contrato; migração via arquivo de backup do CareLife (`format: 1`).
4. Ativar `sw.js` + Web Push para notificações com o app fechado.

## Registro de progresso

- Estrutura: shell responsivo, navegação inferior/lateral, identidade visual e ícones, autenticação via conta, onboarding com aviso LGPD.
- Pacientes: cadastro completo, idade automática, médicos (principal), contatos (acionar primeiro), cuidados especiais com prioridade, arquivar, exportar, excluir.
- Rotina e medicamentos: recorrência diária/semanal/intervalo/única, vários horários, administrado/não administrado com motivo obrigatório, horário real, responsável, status visual, lembretes.
- Relatórios: campos do dia, sinais vitais, relato livre, preenchimento a partir dos registros, resumo automático fiel, versões, PDF, cópia, PDF do período.
- Emergência: botão sempre visível, dados críticos, contatos por prioridade, 192/193/190 com confirmação, localização/endereço para compartilhar.
- Agenda e consultas, anexos (fotos/PDF), histórico com filtros por categoria e período, backup/restauração, auditoria.
- Testado em localhost (adaptador de desenvolvimento, dados fictícios removidos depois): cadastro, medicamento com 2 horários, status atrasado, não administrado com motivo, sinal vital, resumo, versões, PDF, emergência, rotina semanal com validação, contato, compromisso, exclusão em cascata; telas em 375px e desktop.

## Versão 1.1 — Login administrado, cofre cifrado e Financeiro (12/12/2026)

### Controle de acesso (verificado no servidor)
Regras do banco declaradas na publicação (aplicadas pela plataforma, não pela tela):

| Caminho | Leitura | Escrita | Conteúdo |
|---|---|---|---|
| `app/registry` | administrador | só a conta dona | cadastro das cuidadoras, chave pública do admin, cópias de segurança das chaves |
| `logins/<hash do e-mail>` | quem foi convidado | só a conta dona | status, nome, pacote da senha temporária |
| `access/<conta>` | administrador | a própria pessoa | último acesso e ativação |
| `data/users/<conta>/cl-<cuidadora>/…` | só a própria conta | só a própria conta | senha definitiva e todos os dados, cifrados |

- Não há cadastro público. Só a conta dona do CareLife grava acessos; o painel exige essa conta **e** a senha do administrador.
- Senhas: PBKDF2-SHA256 (310 mil iterações); só um verificador é guardado. Nenhuma senha em texto puro, nenhuma senha fixa no código.
- Cada cuidadora tem uma chave AES-256 própria. Documentos e arquivos são cifrados antes de sair do aparelho; só o campo `date` fica visível (para busca por período).
- O administrador guarda uma cópia da chave de cada cuidadora cifrada com sua chave RSA (que só abre com a senha do admin). Assim, "Nova senha temporária" não apaga dados e o admin nunca vê a senha da cuidadora.
- Limite honesto: o bloqueio impede a entrada pelo CareLife; para cortar de vez o acesso à página, remova também o convite no botão Compartilhar.
- "Esqueci minha senha": o Claude Pages não envia e-mails; a cuidadora pede uma senha temporária ao administrador. Recuperação por e-mail fica para a fase 2 (VPS).
- Sessão: só nesta aba (12 h) ou "Manter conectada" (30 dias). Sem "Manter conectada", sai após 30 min sem uso.

### Financeiro
Coleções `billing` (1 por paciente), `charges`, `payments`, `expenses`; valores em centavos. Status da cobrança calculado pelos pagamentos. Correções guardam a versão anterior e o motivo em `changes`; exclusão é lógica (`deleted`) e continua no histórico. Cobranças só são criadas com confirmação e com bloqueio de período sobreposto.
