# CareLife

Aplicativo para cuidadoras organizarem os cuidados dos seus pacientes: agenda, medicamentos, rotinas, relatórios diários, documentos, médicos, emergência e financeiro.

Powered by Londero Company.

## Como está organizado

```
wrangler.jsonc          configuração do Worker no Cloudflare (arquivos estáticos + API + banco D1)
src/worker.js           entrada do Worker: /api/* vai para a API, o resto são os arquivos do app
functions/api/          a API: login, sessões, regras de acesso, dados e anexos
public/                 o app (o que o navegador baixa)
  index.html            página de entrada (módulos ES, sem etapa de build)
  _headers              cabeçalhos de segurança
  css/app.css           estilos
  js/app.js             início, navegação, login e sessão
  js/auth/              criptografia (Web Crypto) e contas
  js/data/              store.js (repositório), adapter-vault.js (cifra), adapter-server.js (API), api.js
  js/domain/            regras: agenda, registros, financeiro, PDF
  js/views/             telas
  js/ui/                componentes e ícones
  icons/                ícones do app
ARQUITETURA.md          decisões de arquitetura, segurança e LGPD
```

## Publicar no Cloudflare (Workers)

O projeto é um **Worker** ligado a este repositório. Cada commit no `main` publica sozinho.

1. *Workers & Pages > carelife > Settings > Build*: comando de build **vazio**, comando de deploy **`npx wrangler deploy`**, diretório raiz **`/`**.
2. **Banco D1:** já está declarado no `wrangler.jsonc` (binding `DB`, banco `carelife`). No primeiro deploy o Cloudflare cria o banco sozinho; as tabelas são criadas no primeiro acesso.
   Se o deploy reclamar do banco: crie em *Storage & Databases > D1 > Create* um banco `carelife`, copie o **Database ID** e coloque em `wrangler.jsonc` como `"database_id": "..."`.
3. *Settings > Variables and Secrets > Add*: tipo **Secret**, nome **`SETUP_CODE`**, valor: um código só seu (ex.: uma frase longa).
4. Abra o endereço do Worker. Na primeira vez aparece **Configuração inicial do administrador**: informe o `SETUP_CODE`, seu e-mail e uma senha forte.
5. No painel do administrador, crie as cuidadoras e entregue a cada uma o endereço do site e a senha temporária.

Depois de criar o administrador, o `SETUP_CODE` não abre mais nada (a configuração só acontece uma vez), mas mantenha-o secreto.
Atenção: versões de prévia (outros branches) usam o **mesmo banco** da produção.

## Rodar no computador

Precisa do Node.js. Crie um arquivo `.dev.vars` com `SETUP_CODE=teste-local` e rode na pasta do projeto:

```bash
npx wrangler dev
```

Depois abra http://localhost:8787. Use apenas dados fictícios nos testes.

## Segurança

- Não existe senha administrativa no código. O administrador é criado no primeiro acesso, com o `SETUP_CODE`.
- Senhas nunca saem do aparelho: o servidor recebe só uma prova derivada (PBKDF2, 310.000 iterações) e guarda o hash dela.
- Os dados de cada cuidadora são cifrados com uma chave própria antes de sair do aparelho. Nem o servidor nem o administrador leem pacientes ou registros.
- O servidor confere a sessão a cada pedido: conta bloqueada/desativada ou senha redefinida derrubam a sessão na hora.
- 5 senhas erradas seguidas travam a conta por 15 minutos.

Detalhes em [ARQUITETURA.md](ARQUITETURA.md).
