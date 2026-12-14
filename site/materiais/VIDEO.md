# Vídeo do topo da landing

**Jornada:** começa no close do pargo sobre o gelo e a câmera recua até mostrar o balcão inteiro da peixaria, com a parede de azulejo branco e a faixa azul-cobalto.

Até o vídeo chegar, o topo troca as duas fotos (quadro A → quadro B) com a rolagem. Quando ele chegar, o mesmo lugar passa a tocar o vídeo, amarrado à rolagem: cada pedaço do vídeo corresponde a um pedaço da página.

## O que gerar

São dois vídeos de cerca de 5 s cada, um em cada formato. Use o **quadro A como primeiro quadro** e o **quadro B como último**, se a ferramenta deixar.

| Formato | Primeiro quadro | Último quadro | Resolução |
|---|---|---|---|
| 16:9 (computador) | `quadro-a-16x9.jpg` | `quadro-b-16x9.jpg` | 1920×1080 |
| 9:16 (celular) | `quadro-a-9x16.jpg` | `quadro-b-9x16.jpg` | 1080×1920 |

**Parâmetros:**
- duração de 5 s;
- 24 ou 30 fps;
- movimento baixo (2 a 4 de 10);
- a mesma seed nos dois formatos;
- som, loop e interpolação desligados;
- qualidade máxima, sem marca d'água.

Gere 3 ou 4 de cada e escolha o que não deforma o peixe.

## Prompt (16:9; no 9:16 troque "wide 16:9 frame" por "vertical 9:16 frame")

```
Slow, smooth dolly-out in a small clean fish market, wide 16:9 frame. The shot starts on an extreme close-up of the head of one whole fresh red snapper lying on crushed ice on a brushed stainless steel counter, clear bright eye, glossy red-pink scales, half a lemon and parsley beside it. The camera pulls straight back and slightly up, revealing the whole display counter: rows of whole sea bass, sardines and pink prawns on crushed ice, and behind them a wall of plain white square tiles with one horizontal band of cobalt blue tiles; a tall window on the left lets in soft cool early-morning light.
One single continuous shot, no cuts, slow constant camera speed, the snapper stays in the lower centre of the frame the whole time.
Timeline: 0–1.5 s close on the snapper's eye and scales; 1.5–3 s the ice, lemon and parsley come into view; 3–4.2 s the other fish and prawns on the counter appear; 4.2–5 s the full counter and the tiled wall, camera settles.
Lighting: soft cool window light from the left, short soft shadows, photorealistic, highly detailed, natural colours.
```

**Negativo:**
```
text, letters, logo, watermark, price tags, signs, people, hands, extra objects, duplicate fish, camera shake, fast motion, cuts, scene change, flicker, morphing, warping, melting, fish moving or flapping, water splashes, smoke, steam, sparkles, lens flare, color shift, motion blur
```

## Quando os vídeos chegarem

Coloque os dois arquivos em `site/materiais/` e rode, dentro de `site/`:

```bash
bash scripts/video-rolagem.sh materiais/topo-16x9.mp4 public/media/topo.mp4 1920
```

```bash
bash scripts/video-rolagem.sh materiais/topo-9x16.mp4 public/media/topo-m.mp4 1080
```

Depois preencha `VIDEO` no começo de `public/js/site.js`:

```js
const VIDEO = { src: 'media/topo.mp4', srcM: 'media/topo-m.mp4' };
```

E publique com `npm run deploy`. Cada vídeo de 5 s fica com cerca de 15 a 20 MB. O limite de um arquivo no Cloudflare é 25 MB.

Se quiser, mande os vídeos para o Claude converter, conferir quadro a quadro e ligar.
