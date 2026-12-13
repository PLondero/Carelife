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
         adapter-server.js  persistência na API própria (Cloudflare Pages Functions + D1)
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

Hospedagem atual: **Cloudflare Workers** com arquivos estáticos (`public/`). O adaptador `adapter-server.js` fala com a API em `functions/api/[[path]].js` (chamada por `src/worker.js`), que guarda tudo no banco **D1**:

| Tabela | Conteúdo |
|---|---|
| users | administrador e cuidadoras: e-mail, situação, pacotes de senha (sal + verificador + chave cifrada), cópia cifrada da chave de dados para o administrador |
| sessions | hash do token de cada sessão, validade e o `nonce` da senha (senha redefinida = sessão inválida) |
| docs | documentos de cada cuidadora (`uid`, coleção, id), já cifrados; só `date` fica aberto, para buscas por período; `seq` permite sincronização incremental |
| files / chunks | anexos cifrados, em pedaços de 1 MB |

Sincronização: `/api/sync?after=<seq>` devolve só o que mudou (inclui exclusões). O app consulta a cada 20 s com a tela aberta, ao voltar para a aba e logo após cada gravação.

Migrar para outra hospedagem = reimplementar a mesma API (as rotas estão todas no arquivo acima). Telas e regras não mudam.

## Dados

Cada coleção abaixo é separada por cuidadora no servidor (`docs.uid`); o conteúdo é cifrado no aparelho.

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

- Login obrigatório (e-mail e senha criados pelo administrador, HTTPS). Sem login, a API não entrega nada.
- Área privada por usuário; outra cuidadora convidada tem sua própria área.
- Trilha de auditoria mensal; histórico de versões dos relatórios (últimas 30).
- Portabilidade: exportação JSON por paciente e backup completo; restauração de backup.
- Eliminação: exclusão definitiva em cascata (registros + arquivos), com confirmação digitando o nome.
- Nenhuma credencial no código. Nenhum dado de paciente em URL. Valores exibidos sempre escapados.
