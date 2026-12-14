#!/usr/bin/env bash
# Tudo do robô num comando só (rode na pasta do projeto, no shell da Oracle):
#   ./scripts/bot.sh instalar     Docker (se faltar) + .env + sobe o robô
#   ./scripts/bot.sh conectar     mostra o QR code / código de pareamento (Ctrl+C sai, o robô continua)
#   ./scripts/bot.sh logs         acompanha o que o robô está fazendo
#   ./scripts/bot.sh status       container e uso de memória/CPU
#   ./scripts/bot.sh simular      conversa com a atendente no terminal, sem WhatsApp
#   ./scripts/bot.sh pedidos      pedidos das últimas 24h
#   ./scripts/bot.sh atualizar    git pull + reconstrói + reinicia
#   ./scripts/bot.sh reiniciar | parar | iniciar
#   ./scripts/bot.sh backup       copia dados/ (login do WhatsApp + conversas + pedidos) para backups/
#   ./scripts/bot.sh desconectar  apaga o login do WhatsApp (para conectar outro número)
set -euo pipefail
cd "$(dirname "$0")/.."

SUDO=""
if command -v docker >/dev/null && ! docker info >/dev/null 2>&1; then SUDO="sudo"; fi
dc() { $SUDO docker compose "$@"; }

instalar_docker() {
    if command -v docker >/dev/null && $SUDO docker compose version >/dev/null 2>&1; then
        echo "==> Docker já instalado ($(docker --version))"
        return
    fi
    echo "==> Instalando Docker"
    if command -v apt-get >/dev/null; then
        curl -fsSL https://get.docker.com | sudo sh
    elif command -v dnf >/dev/null; then
        # Oracle Linux
        sudo dnf install -y dnf-plugins-core
        sudo dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
        sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
    else
        echo "Sistema não reconhecido: instale o Docker manualmente." >&2
        exit 1
    fi
    sudo systemctl enable --now docker
    sudo usermod -aG docker "$USER" || true
    SUDO="sudo"
}

valor_env() { grep -E "^$1=" .env | head -1 | cut -d= -f2-; }
definir_env() {
    local tmp; tmp="$(mktemp)"
    awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k"="v; feito=1; next} {print} END{if(!feito) print k"="v}' .env > "$tmp"
    cat "$tmp" > .env && rm -f "$tmp"
}

preparar_env() {
    [ -f .env ] || cp .env.example .env
    chmod 600 .env
    if [ -z "$(valor_env OPENROUTER_API_KEY)" ]; then
        read -rsp "Chave do OpenRouter (sk-or-...): " k; echo
        definir_env OPENROUTER_API_KEY "$k"
    fi
    if [ -z "$(valor_env DONO_TELEFONE)" ]; then
        read -rp "WhatsApp do dono que recebe os pedidos (55DDDNUMERO): " t
        definir_env DONO_TELEFONE "$(echo "$t" | tr -cd '0-9')"
    fi
    if ! grep -qE '^PAREAR_TELEFONE=.' .env; then
        read -rp "Número do WhatsApp do RESTAURANTE para conectar por código (Enter = usar QR code): " p
        definir_env PAREAR_TELEFONE "$(echo "$p" | tr -cd '0-9')"
    fi
}

preparar_pastas() {
    mkdir -p dados backups
    # o container roda como usuário "node" (uid 1000); só muda o dono se precisar (com sudo, porque o usuário da VM não é o 1000)
    if [ -n "$(find dados \! -uid 1000 -print -quit)" ]; then
        if [ "$(id -u)" = 1000 ]; then chown -R 1000:1000 dados; else sudo chown -R 1000:1000 dados; fi
    fi
}

cmd="${1:-ajuda}"
case "$cmd" in
    instalar)
        instalar_docker
        preparar_env
        preparar_pastas
        dc up -d --build
        echo
        echo "==> Robô no ar. Agora conecte o WhatsApp do restaurante:"
        echo "    ./scripts/bot.sh conectar"
        ;;
    conectar)
        echo "(Ctrl+C para sair daqui: o robô continua rodando)"
        dc logs -f --tail 80 bot
        ;;
    logs)       dc logs -f --tail 200 bot ;;
    status)     dc ps; $SUDO docker stats --no-stream nativus-bot-1 2>/dev/null || true ;;
    iniciar)    preparar_pastas; dc up -d ;;
    parar)      dc stop ;;
    reiniciar)  dc up -d --force-recreate bot ;;   # recria: assim o .env é lido de novo
    atualizar)
        git pull --ff-only
        preparar_pastas
        dc up -d --build
        $SUDO docker image prune -f >/dev/null
        ;;
    simular)
        dc run --rm --no-deps -it bot node --disable-warning=ExperimentalWarning src/simulador.js
        ;;
    pedidos)
        dc exec -T bot node --disable-warning=ExperimentalWarning -e '
            const { DatabaseSync } = require("node:sqlite");
            const db = new DatabaseSync("/app/dados/bot.db", { readOnly: true });
            const ps = db.prepare("SELECT * FROM pedidos WHERE criado_em >= ? ORDER BY id").all(Date.now() - 864e5);
            const brl = (v) => "R$ " + Number(v || 0).toFixed(2).replace(".", ",");
            for (const p of ps) {
                const quando = new Date(p.criado_em).toLocaleString("pt-BR", { timeZone: process.env.TZ || "America/Sao_Paulo" });
                console.log(`#${p.id}  ${quando}  ${p.nome_cliente}  ${p.tipo}  ${p.pagamento}  ${brl(p.total)}`);
                for (const i of JSON.parse(p.itens)) console.log(`     ${i.quantidade}x ${i.nome}${i.observacao ? " (" + i.observacao + ")" : ""}`);
                if (p.endereco) console.log(`     ${p.endereco}`);
            }
            console.log(`${ps.length} pedido(s) nas últimas 24h, total ${brl(ps.reduce((s, p) => s + (p.total || 0), 0))}`);
        '
        ;;
    backup)
        mkdir -p backups
        arquivo="backups/dados-$(date +%Y%m%d-%H%M).tar.gz"
        $SUDO tar czf "$arquivo" dados
        $SUDO chown "$(id -u):$(id -g)" "$arquivo"
        ls -1t backups/dados-*.tar.gz | tail -n +15 | xargs -r rm -f   # guarda os 14 mais recentes
        echo "Backup: $arquivo"
        ;;
    desconectar)
        read -rp "Isso desconecta o WhatsApp do robô (conversas e pedidos ficam). Digite SIM: " ok
        [ "$ok" = "SIM" ] || { echo "Cancelado."; exit 1; }
        dc stop bot
        $SUDO rm -rf dados/auth
        dc up -d
        echo "Agora: ./scripts/bot.sh conectar"
        ;;
    *)
        sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
        ;;
esac
