#!/usr/bin/env bash
# Site (landing + painel) na Cloudflare, operado da VM da Oracle sem instalar Node: tudo roda num contêiner node:24.
#
#   ./scripts/site.sh publicar      envia a landing e o Worker para a Cloudflare (wrangler deploy)
#   ./scripts/site.sh configurar    cria o caminho secreto, a senha, o autenticador e o segredo da ponte
#                                   (--so senha|caminho|totp|ponte troca só um deles)
#   ./scripts/site.sh segredos      lista os nomes dos segredos do Worker (nunca os valores)
#
# Precisa de um token da Cloudflare (modelo "Edit Cloudflare Workers") em site/.cloudflare (fora do git):
#   CLOUDFLARE_API_TOKEN=...
#   CLOUDFLARE_ACCOUNT_ID=762fe93850d238b22cac17ead40753c7
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
CRED="$RAIZ/site/.cloudflare"

command -v docker >/dev/null || { echo "Docker não encontrado. Rode antes ./scripts/bot.sh instalar."; exit 1; }
if [ ! -f "$CRED" ]; then
  echo "Falta $CRED com o token da Cloudflare."
  read -rsp "Cole o CLOUDFLARE_API_TOKEN (não aparece na tela): " TOKEN; echo
  [ -n "$TOKEN" ] || { echo "Token vazio."; exit 1; }
  umask 077
  printf 'CLOUDFLARE_API_TOKEN=%s\nCLOUDFLARE_ACCOUNT_ID=%s\n' "$TOKEN" "762fe93850d238b22cac17ead40753c7" > "$CRED"
  echo "Salvo em $CRED (só o seu usuário lê)."
fi

node_run() {
  docker run --rm -it --env-file "$CRED" -e HOME=/tmp -e WRANGLER_SEND_METRICS=false \
    --user "$(id -u):$(id -g)" -v "$RAIZ:/repo" -w /repo/site node:24-slim bash -c "$1"
}
PREP='[ -d node_modules ] || npm ci --no-audit --no-fund'

case "${1:-}" in
  publicar)   node_run "$PREP && npx wrangler deploy" ;;
  configurar) shift; node_run "$PREP && node scripts/configurar.mjs $*"
              echo; echo "Se o bot já roda nesta VM, reinicie para ele pegar a ponte: ./scripts/bot.sh reiniciar" ;;
  segredos)   node_run "$PREP && npx wrangler secret list" ;;
  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
