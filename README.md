# CareLife

Aplicativo para cuidadoras organizarem os cuidados dos seus pacientes: agenda, medicamentos, rotinas, relatórios diários, documentos, médicos, emergência e financeiro.

Powered by Londero Company.

## Como está organizado

```
index.html              página de entrada (módulos ES, sem etapa de build)
_headers                cabeçalhos de segurança do Cloudflare Pages
css/app.css             estilos
functions/api/          servidor (Cloudflare Pages Functions): login, sessões, regras de acesso, dados
js/app.js               início, navegação, login e sessão
js/auth/                criptografia (Web Crypto) e contas
js/data/                camada de dados, separada da interface
  store.js              repositório usado pelas telas
  adapter-vault.js      cifra/decifra cada registro (AES-GCM) no aparelho
  adapter-server.js     conversa com a API (/api) e sincroniza as alterações
  api.js                cliente HTTP
js/domain/              regras: agenda, registros, financeiro, PDF
js/views/               telas
js/ui/                  componentes e ícones
icons/                  ícones do app
ARQUITETURA.md          decisões de arquitetura, segurança e LGPD
```

## Publicar no Cloudflare Pages

1. **Banco de dados:** no painel do Cloudflare, *Storage & Databases > D1 > Create database* (ex.: `carelife`). As tabelas são criadas sozinhas no primeiro acesso.
2. **Projeto Pages** (ligado a este repositório no GitHub):
   - *Settings > Build*: framework **None**, comando de build **vazio**, diretório de saída **`/`** (a raiz do repositório).
   - *Settings > Bindings > Add > D1 database*: nome da variável **`DB`**, banco `carelife`.
   - *Settings > Variables and Secrets > Add*: tipo **Secret**, nome **`SETUP_CODE`**, valor: um código só seu (ex.: uma frase longa).
3. Faça um novo deploy (*Deployments > Retry deployment*, ou envie um commit).
4. Abra o endereço do site. Na primeira vez aparece **Configuração inicial do administrador**: informe o `SETUP_CODE`, seu e-mail e uma senha forte.
5. No painel do administrador, crie as cuidadoras e entregue a cada uma o endereço do site e a senha temporária.

Depois de criar o administrador, o `SETUP_CODE` não abre mais nada (a configuração só acontece uma vez), mas mantenha-o secreto.

## Rodar no computador

Precisa do Node.js. Na pasta do projeto:

```bash
npx wrangler pages dev . --d1 DB=carelife-local --binding SETUP_CODE=teste-local
```

Depois abra http://localhost:8788. Use apenas dados fictícios nos testes.

## Segurança

- Não existe senha administrativa no código. O administrador é criado no primeiro acesso, com o `SETUP_CODE`.
- Senhas nunca saem do aparelho: o servidor recebe só uma prova derivada (PBKDF2, 310.000 iterações) e guarda o hash dela.
- Os dados de cada cuidadora são cifrados com uma chave própria antes de sair do aparelho. Nem o servidor nem o administrador leem pacientes ou registros.
- O servidor confere a sessão a cada pedido: conta bloqueada/desativada ou senha redefinida derrubam a sessão na hora.
- 5 senhas erradas seguidas travam a conta por 15 minutos.

Detalhes em [ARQUITETURA.md](ARQUITETURA.md).
