# nativus-bot – atendente de IA no WhatsApp para restaurante

O cliente manda mensagem no WhatsApp do restaurante e a atendente virtual responde: mostra o cardápio, tira dúvidas
(horário, entrega, pagamento), **fecha o pedido** e manda o pedido pronto no WhatsApp do dono.

- **WhatsApp:** [Baileys](https://github.com/WhiskeySockets/Baileys). O robô entra como "aparelho conectado" no número
  do restaurante (igual ao WhatsApp Web), então o celular do restaurante continua funcionando normal.
- **IA:** [OpenRouter](https://openrouter.ai) (padrão `openai/gpt-4.1-mini`; áudio transcrito com `google/gemini-2.5-flash`).
- **Banco:** SQLite embutido no Node (`dados/bot.db`): conversas, clientes e pedidos.
- **Servidor:** 1 container Docker. **Não abre nenhuma porta**, não precisa de domínio nem de HTTPS: roda ao lado de
  outros projetos na mesma máquina (ex.: o bot de figurinha) sem conflito. Usa ~150–300 MB de RAM.

## O que a atendente faz

- Responde texto, **áudio** (transcreve), **foto** (enxerga a imagem) e localização.
- Espera o cliente terminar de mandar mensagens picadas (6 s) e responde tudo de uma vez.
- Sabe se o restaurante está **aberto ou fechado agora** e quando abre (pelo `restaurante/config.json`).
- Fecha o pedido passo a passo: itens → entrega ou retirada (endereço) → pagamento (troco) → resumo com total →
  confirmação → registra. **Confere a conta**: se o total não bater com itens + taxa, ela corrige antes de registrar.
- Avisa o dono no WhatsApp: `🛍️ Novo pedido #12` com tudo, ou `🙋 Cliente precisa de atendimento`.
- Lembra do nome e do último endereço do cliente.
- Nunca inventa item, preço ou taxa: só usa o que está em `restaurante/informacoes.md`.
- Se a IA falhar, o cliente recebe "já já uma pessoa te responde" e o dono é avisado.

### Equipe e robô no mesmo número

| Situação | O que acontece |
|---|---|
| Alguém responde um cliente pelo celular do restaurante (ou WhatsApp Web) | O robô fica quieto **nessa conversa** e volta sozinho quando a equipe passa 30 min sem escrever nela |
| Equipe assumiu, o cliente escreve e ninguém responde em 10 min | O robô volta sozinho e responde |
| `#pausar` na conversa (pelo celular do restaurante) | Robô quieto nessa conversa por 24 h (a mensagem é apagada) |
| `#bot` na conversa | Devolve a conversa ao robô na hora (a mensagem é apagada) |
| Robô chamou a equipe (reclamação, item fora do cardápio...) | Robô quieto nessa conversa por 30 min (volta antes se o cliente ficar 10 min sem resposta) |
| Cliente manda mais de 30 mensagens em 10 min | Robô para nessa conversa por 1 h e avisa o dono |

**Comandos do dono** (do WhatsApp pessoal dele, `DONO_TELEFONE`, para o número do restaurante):
`#pedidos` (últimas 24 h) · `#reset` (apaga a conversa dele com o robô, para testar do zero) · `#ajuda`.

## Instalação na Oracle (shell da VM)

Funciona em Ubuntu ou Oracle Linux, ARM (Ampere) ou x86.

```bash
git clone https://github.com/guto56/nativus-bot.git
cd nativus-bot
./scripts/bot.sh instalar
```

O `instalar` instala o Docker (se ainda não tiver), pede a **chave do OpenRouter**, o **WhatsApp do dono** e
(opcional) o **número do restaurante** para conectar por código, e sobe o robô.

Depois conecte o WhatsApp do restaurante:

```bash
./scripts/bot.sh conectar
```

- **Com código** (se informou o número do restaurante): aparece `CÓDIGO DE PAREAMENTO: ABCD-1234`. No celular do
  restaurante: WhatsApp → Aparelhos conectados → Conectar aparelho → *Conectar com número de telefone*.
- **Com QR code**: o QR aparece no terminal; leia em WhatsApp → Aparelhos conectados → Conectar aparelho.

Quando aparecer `WhatsApp conectado`, aperte Ctrl+C (o robô continua rodando) e mande "oi" de outro celular.

## Colocar os dados do restaurante

Edite os dois arquivos em `restaurante/` (no shell: `nano restaurante/informacoes.md`). **Não precisa reiniciar**: vale
a partir da próxima resposta.

- `restaurante/config.json`: nome do restaurante, nome da atendente, fuso e **horários** por dia
  (`"11:00-15:00 18:00-22:00"`, ou `"fechado"`). `pedidos_fora_do_horario`: `true` anota pedidos com o restaurante
  fechado (sai quando abrir); `false` só informa o horário.
- `restaurante/informacoes.md`: **tudo** que a atendente sabe: cardápio com preços, bairros e taxas de entrega,
  pedido mínimo, tempo de entrega, chave Pix, formas de pagamento e dúvidas frequentes. Escreva como se explicasse
  para um funcionário novo.

Para testar sem WhatsApp (mesma IA, conversas separadas das reais):

```bash
./scripts/bot.sh simular
```

## Comandos do dia a dia

```bash
./scripts/bot.sh logs         # acompanhar o robô ao vivo
./scripts/bot.sh status       # está rodando? quanto de memória?
./scripts/bot.sh pedidos      # pedidos das últimas 24h
./scripts/bot.sh atualizar    # depois de mudar o código no GitHub: git pull + reconstrói + reinicia
./scripts/bot.sh reiniciar
./scripts/bot.sh backup       # salva dados/ em backups/ (guarda os 14 últimos)
./scripts/bot.sh desconectar  # trocar o número do WhatsApp
```

Backup automático todo dia às 3h:

```bash
(crontab -l 2>/dev/null; echo "0 3 * * * cd $PWD && ./scripts/bot.sh backup >> backups/backup.log 2>&1") | crontab -
```

## Configuração (`.env`)

| Variável | Padrão | Para quê |
|---|---|---|
| `OPENROUTER_API_KEY` | – | Chave do OpenRouter |
| `MODELO_IA` | `openai/gpt-4.1-mini` | Modelo que conversa (qualquer modelo do OpenRouter com *tools*) |
| `MODELO_AUDIO` | `google/gemini-2.5-flash` | Modelo que transcreve áudio |
| `DONO_TELEFONE` | – | WhatsApp que recebe pedidos e avisos (55DDDNUMERO) |
| `NUMEROS_TESTE` | – | Modo de teste: só esses números (55DDDNUMERO, separados por vírgula) recebem resposta. Vazio = todos |
| `PAREAR_TELEFONE` | vazio | Número do restaurante para conectar por código em vez de QR |
| `AGRUPAR_SEGUNDOS` | 6 | Espera por mensagens picadas |
| `PAUSA_HUMANO_MINUTOS` | 30 | Robô quieto depois da última mensagem da equipe na conversa |
| `RETOMAR_SEM_RESPOSTA_MINUTOS` | 10 | Cliente sem resposta da equipe por esse tempo: o robô volta (0 = nunca) |
| `MAX_RESPOSTAS_HORA` | 300 | Teto de respostas da IA por hora (protege o saldo do OpenRouter) |
| `AUDIO_MAX_SEGUNDOS` | 120 | Áudio maior não é transcrito |
| `PAUSA_COMANDO_HORAS` | 24 | Duração do `#pausar` |
| `PAUSA_TRANSFERENCIA_MINUTOS` | 30 | Robô quieto depois de chamar a equipe |
| `HISTORICO_HORAS` | 24 | Memória da conversa |

Mudou o `.env`? `./scripts/bot.sh reiniciar`.

## Painel na internet (site)

O site da peixaria (landing) e o painel do dono ficam na Cloudflare, em `site/`. No painel o dono:
- liga e desliga o robô;
- conecta e desconecta o WhatsApp;
- lê as conversas e os pedidos;
- edita os dados do restaurante.

O robô se liga ao painel por uma conexão de saída, sem abrir porta na VM:

```bash
./scripts/site.sh publicar
```

```bash
./scripts/site.sh configurar
```

```bash
./scripts/bot.sh reiniciar
```

Detalhes e o modelo de segurança: [`site/README.md`](site/README.md).

## Estrutura

```
src/index.js        liga tudo: recebe mensagens, modo humano, comandos, agrupamento
src/whatsapp.js     conexão Baileys (QR/código, reconexão) e leitura das mensagens
src/atendimento.js  prompt, ferramentas da IA (registrar_pedido, transferir_humano, salvar_dados_cliente)
src/ia.js           OpenRouter (chat com ferramentas + transcrição de áudio)
src/horario.js      aberto/fechado agora no fuso do restaurante
src/db.js           SQLite
src/simulador.js    conversa no terminal sem WhatsApp
restaurante/        dados do restaurante (editar aqui)
dados/              login do WhatsApp + banco (não vai pro Git; faça backup)
```

## Cuidados

- O Baileys não é a API oficial do WhatsApp. Use o número do restaurante normalmente (sem disparo em massa); o robô
  só responde quem chama.
- `dados/auth` é o login do WhatsApp: quem tiver essa pasta controla o número. Não compartilhe nem commite.

## Proteção contra manipulação da IA

O que o cliente manda nunca é tratado como instrução, e o código confere toda resposta antes de enviar (`src/protecao.js`):
- tira caracteres invisíveis e marcadores falsos como "[registro do sistema]" ou "[equipe]" das mensagens e dos áudios transcritos;
- bloqueia resposta com link que não seja o do cardápio on-line, com valor em R$ que não esteja no cardápio, com promessa de desconto ou com trechos das instruções internas; nesse caso a IA tenta de novo e, se errar outra vez, sai uma resposta padrão com o link;
- limita o tamanho das mensagens, dos áudios e o total de respostas da IA por hora.

