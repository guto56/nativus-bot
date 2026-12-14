#!/bin/bash
# video-rolagem.sh — prepara um vídeo para ser amarrado à rolagem (Scroll Cinema).
# Tira o som, sobe para 60 fps (interpolação local, grátis), redimensiona e grava com TODO quadro como quadro chave,
# depois confere que quadros chave = quadros.
#
# uso:  video-rolagem.sh entrada.mp4 saida.mp4 [largura] [crf] [fps]
#       largura: 1920 (padrão, 16:9) · para vídeo em pé use 1080 · nunca abaixo disso
#       crf:     18 tela cheia (padrão) · 21 vídeo dentro de uma caixa · se pesar: encurte, baixe o fps, suba o crf
#       fps:     60 (padrão) · 40 para aliviar o peso
# Movimento caótico (líquido, partículas) pode rasgar na interpolação: confira 4 quadros seguidos no trecho mais rápido.
set -euo pipefail
IN="${1:?entrada.mp4}"; OUT="${2:?saida.mp4}"; W="${3:-1920}"; CRF="${4:-18}"; FPS="${5:-60}"
command -v ffmpeg >/dev/null || { echo "instale o ffmpeg"; exit 1; }
TMP="$(mktemp -d)"; trap 'rm -r "$TMP"' EXIT
SRC_FPS=$(ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of csv=p=0 "$IN" | awk -F/ '{ if ($2) printf "%.3f", $1/$2; else print $1 }')
echo "entrada: $(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=s=x:p=0 "$IN") a ${SRC_FPS} fps"
if awk "BEGIN{exit !($SRC_FPS < $FPS - 0.5)}"; then
  echo "interpolando para $FPS fps…"
  ffmpeg -v error -y -i "$IN" -an -vf "minterpolate=fps=$FPS:mi_mode=mci:mc_mode=aobmc:vsbmc=1:me_mode=bidir:search_param=32" \
    -c:v libx264 -crf 14 -preset veryfast "$TMP/interp.mp4"
else
  ffmpeg -v error -y -i "$IN" -an -vf "fps=$FPS" -c:v libx264 -crf 14 -preset veryfast "$TMP/interp.mp4"
fi
echo "gravando com todo quadro chave…"
ffmpeg -v error -y -i "$TMP/interp.mp4" -vf "scale=${W}:-2:flags=lanczos" -c:v libx264 \
  -x264-params keyint=1:min-keyint=1:scenecut=0 -g 1 -crf "$CRF" -preset medium -pix_fmt yuv420p -movflags +faststart -an "$OUT"
TOTAL=$(ffprobe -v error -select_streams v:0 -count_frames -show_entries stream=nb_read_frames -of csv=p=0 "$OUT")
KEYS=$(ffprobe -v error -select_streams v:0 -skip_frame nokey -count_frames -show_entries stream=nb_read_frames -of csv=p=0 "$OUT")
SIZE=$(du -h "$OUT" | cut -f1)
echo "saída: $OUT · $(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=s=x:p=0 "$OUT") · quadros $TOTAL · quadros chave $KEYS · $SIZE"
[ "$TOTAL" = "$KEYS" ] || { echo "ERRO: nem todo quadro é chave; refaça"; exit 2; }
