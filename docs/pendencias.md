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
- Em andamento.
