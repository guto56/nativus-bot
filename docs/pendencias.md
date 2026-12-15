# Pendências

Atualizado em 14/12/2026.

## Bot do WhatsApp (pronto no repositório, ainda não instalado)
- [ ] Rodar na VM da Oracle (nada foi executado lá ainda):
  - `git clone -b claude/admiring-franklin-ft2ur6 https://github.com/guto56/nativus-bot.git && cd nativus-bot`
  - `./scripts/bot.sh instalar` (pede a chave do OpenRouter, o WhatsApp do dono e, opcional, o número do restaurante)
  - `./scripts/bot.sh conectar` (QR code ou código de pareamento)
  - `./scripts/bot.sh simular` para testar sem WhatsApp
- [ ] Trocar os dados de exemplo pelos do restaurante: `restaurante/config.json` e `restaurante/informacoes.md`.
- [ ] Confirmar que o número do restaurante não é o mesmo do bot de figurinha.
- [ ] Primeiro teste real: conexão do WhatsApp e respostas do OpenRouter (só foram testadas com simulação).
- [ ] Backup diário (cron do README).

## Site (landing + painel admin na Cloudflare)
Pronto no repositório e testado localmente (landing nos 12 tamanhos de tela e no WCAG; painel de ponta a ponta com o robô de verdade ligado pela ponte).
- [ ] **Publicar da VM da Oracle**: criar o token "Edit Cloudflare Workers" e rodar `./scripts/site.sh publicar`. Daqui não foi possível: o proxy desta sessão troca o token temporário que o wrangler usa para enviar os arquivos da landing.
- [ ] `./scripts/site.sh configurar` (caminho secreto, senha, autenticador e ponte) e depois `./scripts/bot.sh reiniciar`.
- [ ] Guardar o endereço do painel e a senha num gerenciador de senhas.
- [ ] Pôr o número do WhatsApp do robô em `site/public/js/site.js` (os botões de WhatsApp da landing só aparecem com ele).
- [ ] Quando o cardápio on-line mudar de preço, atualizar a tabela de `site/public/index.html` (o robô não cita preços: manda o link).
- [ ] Opcional: domínio próprio no lugar de `nativus-site.hrycsngb42.workers.dev`.
