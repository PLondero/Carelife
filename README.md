# CareLife

Aplicativo para cuidadoras organizarem os cuidados dos seus pacientes: agenda, medicamentos, rotinas, relatórios diários, documentos, médicos, emergência e financeiro.

Powered by Londero Company.

## Como está organizado

```
index.html              página de entrada (módulos ES, sem etapa de build)
css/app.css             estilos
js/app.js               início, navegação, login e sessão
js/auth/                criptografia (Web Crypto) e contas
js/data/                camada de dados, separada da interface
  store.js              repositório usado pelas telas
  adapter-vault.js      cifra/decifra cada registro (AES-GCM)
  adapter-claude.js     banco do Claude Pages
  adapter-local.js      só para desenvolvimento local (fica fora do pacote)
js/domain/              regras: agenda, registros, financeiro, PDF
js/views/               telas
js/ui/                  componentes e ícones
icons/                  ícones do app
dist/index.html         versão empacotada em um único arquivo (a publicada)
tools/bundle.ps1        gera o dist/index.html
tools/serve.ps1         servidor local para testes
ARQUITETURA.md          decisões de arquitetura, segurança e LGPD
```

## Rodar no computador (Windows)

Precisa só do PowerShell. Na pasta do projeto:

```powershell
powershell -ExecutionPolicy Bypass -File tools\serve.ps1 -Root (Get-Location).Path -Port 8765
```

Depois abra http://localhost:8765 no navegador. Fora do Claude Pages o app usa um armazenamento local de desenvolvimento no próprio navegador. Use apenas dados fictícios nos testes.

## Gerar a versão para publicar

```powershell
powershell -ExecutionPolicy Bypass -File tools\bundle.ps1 -Root (Get-Location).Path -Out (Join-Path (Get-Location).Path 'dist\index.html')
```

O arquivo `dist/index.html` é o que vai para o Claude Pages.

## Segurança

- Não existe senha administrativa no código. O administrador é criado no primeiro acesso pela conta dona da página.
- Senhas nunca são guardadas: apenas um verificador PBKDF2 (310.000 iterações).
- Os dados de cada cuidadora são cifrados com uma chave própria antes de sair do aparelho.
- As permissões são verificadas pelas regras do banco no servidor.

Detalhes em [ARQUITETURA.md](ARQUITETURA.md).
