# Site do Restaurante Nativu's (landing + painel do robô)

Um Worker da Cloudflare com duas funções:

1. **Landing** (`public/`): uma página só, em HTML puro, com as cores da marca (madeira e laranja do logo).
   - Os dados, as fotos e os preços são os reais, tirados do cardápio on-line do restaurante (restaurantenativus.saipos.com).
   - Os botões "Fazer pedido" levam ao cardápio on-line. Os de WhatsApp aparecem quando `WHATSAPP` for preenchido em `public/js/site.js`.
   - Se os preços mudarem no cardápio on-line, a tabela daqui tem de ser atualizada à mão em `public/index.html`.
2. **Painel** num caminho secreto e aleatório (não é `/admin`). Nele o dono:
   - liga e desliga o atendimento automático;
   - conecta e desconecta o WhatsApp (QR code ou código);
   - lê as conversas, pausa o robô num cliente e vê os pedidos;
   - edita os dados do restaurante e troca o modelo de IA;
   - vê e encerra sessões, e lê o registro do que foi feito.

Endereço: `https://nativus-site.hrycsngb42.workers.dev`

## Publicar e configurar (VM da Oracle)

Tudo roda pelo `scripts/site.sh` da raiz do repositório. Ele usa um contêiner `node:24`, então a VM não precisa ter Node instalado.

1. **Crie o token.** No painel da Cloudflare, vá em *My Profile → API Tokens → Create Token* e use o modelo **Edit Cloudflare Workers** para a sua conta. Na primeira execução, o `site.sh` pede o token e o guarda em `site/.cloudflare`, um arquivo legível só pelo seu usuário e fora do git.
2. **Publique:**
   ```bash
   ./scripts/site.sh publicar
   ```
   O painel fica desligado até o passo 3: sem os segredos, nenhum caminho abre o painel e a ponte responde 503.
3. **Configure os segredos:**
   ```bash
   ./scripts/site.sh configurar
   ```
   O script:
   - sorteia o caminho secreto do painel e mostra o endereço completo (**guarde num gerenciador de senhas**);
   - pede a senha duas vezes, com no mínimo 12 caracteres (ela não aparece na tela e não sai da VM; só o hash vai para a Cloudflare);
   - mostra um QR code para o aplicativo autenticador (Google Authenticator, 2FAS, Aegis…) e pede um código para conferir;
   - cria o segredo da ponte e grava `PONTE_URL` e `PONTE_SEGREDO` no `.env` do robô.
4. **Reinicie o robô** para ele se ligar ao painel:
   ```bash
   ./scripts/bot.sh reiniciar
   ```

Para trocar só um segredo: `./scripts/site.sh configurar --so senha`. As opções são `senha`, `caminho`, `totp` e `ponte`. Trocar a ponte exige reiniciar o robô; trocar o caminho muda o endereço do painel.

## Como o painel fala com o robô (a ponte)

```
navegador ──HTTPS──▶ Worker (painel) ──▶ Durable Object "Ponte" ◀──WebSocket (wss, de saída)── robô na Oracle
```

- **O robô é quem liga para a Cloudflare.** A VM não abre porta nenhuma e não precisa de domínio nem de certificado.
- **Autenticação da ponte:** o Durable Object manda um número aleatório (nonce). O robô responde com `HMAC-SHA256(PONTE_SEGREDO, nonce)`, conferido em tempo constante. Assinatura errada fecha a conexão com o código 4001. O segredo nunca trafega.
- **Comandos:** só os de uma lista fechada (`ACOES` em `src/ponte.js`). O robô confere de novo cada campo antes de agir. Tudo que muda algo vai para o registro, com hora e IP.

## Segurança do painel

- **Caminho secreto:** 24 caracteres aleatórios. Qualquer outro endereço cai na landing ou no 404, igual a uma página que não existe.
- **Login:** senha (hash PBKDF2-SHA256 com 100 mil iterações) **e** código de 6 dígitos do autenticador (TOTP). O mesmo código não vale duas vezes. A mensagem de erro é sempre a mesma, com uma espera aleatória.
- **Força bruta:** 5 erros por IP em 15 minutos bloqueiam o IP. 25 erros no total em 1 hora bloqueiam o login para todos.
- **Sessão:**
  - cookie `__Host-`, `HttpOnly`, `Secure` e `SameSite=Strict`;
  - dura 12 h no máximo, ou 2 h sem uso;
  - só o hash do token fica guardado;
  - a aba Segurança encerra todas as sessões.
- **CSRF:** o servidor confere a origem, o cabeçalho próprio `X-Nativus` e o `Sec-Fetch-Site`.
- **Cabeçalhos:**
  - CSP sem script embutido;
  - HSTS, `X-Frame-Options: DENY`, COOP, CORP e Permissions-Policy;
  - no painel, também `no-store`, `noindex` e `Referrer-Policy: no-referrer`.

## Desenvolver

```bash
npm install
npm run dev
```

O `npm run dev` sobe o site em http://localhost:8787. Os segredos de teste ficam em `.dev.vars`, fora do git:
- `ADMIN_CAMINHO`
- `ADMIN_SENHA_HASH`
- `ADMIN_TOTP`
- `PONTE_SEGREDO`

## Pastas

| Caminho | O que é |
|---|---|
| `public/` | a landing: `index.html`, `css/`, `js/` (`site.js`, `film.js`, `header.js`), `media/`, `fonts/` |
| `src/worker.js` | as rotas (landing, painel, API, ponte) |
| `src/ponte.js` | o Durable Object: sessões, login, limites, registro e a ponte com o robô |
| `src/seguranca.js` | cabeçalhos, senha, TOTP, HMAC |
| `src/admin/` | HTML, CSS e JS do painel (vão dentro do Worker, não em `public/`) |
| `scripts/configurar.mjs` | gera e envia os segredos |

## Antes de virar o site de verdade

Troque os dados fictícios. Procure `data-assumed` em `public/index.html` e altere:
- o preço do quilo;
- os pratos;
- o horário;
- o endereço;
- o número do WhatsApp (`WHATSAPP` em `public/js/site.js`).

As fotos foram geradas por IA (Cloudflare Workers AI, modelos FLUX.2 klein). As fotos reais da peixaria ficam melhores.
