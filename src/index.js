// Ponto de entrada: liga WhatsApp + banco + atendimento.
import pino from 'pino';
import { carregarRestaurante, config, donoJid } from './config.js';
import { abrirBanco } from './db.js';
import { criarAtendimento, reais, textoPedido } from './atendimento.js';
import { transcrever } from './ia.js';
import { iniciarWhatsApp } from './whatsapp.js';

const log = pino({ level: config.logLevel, base: undefined, timestamp: pino.stdTimeFunctions.isoTime });

if (!config.openrouter.apiKey) log.warn('OPENROUTER_API_KEY vazia: o robô vai conectar, mas não vai conseguir responder.');
if (!config.donoTelefone) log.warn('DONO_TELEFONE vazio: os avisos de pedido não serão enviados a ninguém.');

// Valida os arquivos do restaurante logo na largada; depois recarrega a cada resposta (editou, valeu).
let restauranteAtual = carregarRestaurante();
function restaurante() {
    try {
        restauranteAtual = carregarRestaurante();
    } catch (e) {
        log.error({ err: e }, 'erro nos arquivos do restaurante; usando a última versão válida');
    }
    return restauranteAtual;
}

const db = abrirBanco();
const temporizadores = new Map(); // chatId -> agrupamento de mensagens picadas
const filas = new Map();          // chatId -> promessa (uma resposta por vez por conversa)
const imagensPendentes = new Map();
const avisoEnxurrada = new Map();

let wa;

async function avisarDono(texto) {
    const jid = donoJid();
    if (!jid || !wa) return;
    await wa.enviar(jid, texto);
}

const atendimento = criarAtendimento({
    db,
    restaurante,
    log,
    avisarDono,
    async enviarCliente(chatId, texto) {
        const contato = db.contato(chatId);
        const id = await wa.enviar(contato.responder_para, texto);
        db.salvarMensagem(chatId, 'robo', texto, id);
    },
});

function naFila(chatId, tarefa) {
    const anterior = filas.get(chatId) || Promise.resolve();
    const proxima = anterior.then(tarefa).catch((e) => log.error({ err: e, chatId }, 'erro ao responder'));
    filas.set(chatId, proxima);
    proxima.finally(() => { if (filas.get(chatId) === proxima) filas.delete(chatId); });
}

function agendarResposta(chatId) {
    clearTimeout(temporizadores.get(chatId));
    temporizadores.set(chatId, setTimeout(() => {
        temporizadores.delete(chatId);
        naFila(chatId, async () => {
            const contato = db.contato(chatId);
            if (!contato || contato.bloqueado || contato.pausado_ate > Date.now()) return;
            const imagens = imagensPendentes.get(chatId) || [];
            imagensPendentes.delete(chatId);
            await wa.digitando(contato.responder_para, true);
            try {
                await atendimento.responder(chatId, { imagens });
            } finally {
                await wa.digitando(contato.responder_para, false);
            }
        });
    }, config.agruparMs));
}

// Mensagem digitada por uma pessoa no celular do restaurante (não pelo robô)
async function mensagemDaEquipe(n) {
    // O eco do envio do robô pode chegar antes de o id ser registrado: espera um pouco antes de decidir.
    await new Promise((ok) => setTimeout(ok, 1500));
    if (wa.enviadoPeloRobo(n.id) || db.papelDaMensagem(n.id)) return;

    db.registrarContato({ chatId: n.chatId, responderPara: n.responderPara, telefone: n.telefone });
    const comando = n.texto.trim().toLowerCase();
    if (comando === '#pausar') {
        db.pausar(n.chatId, Date.now() + config.pausaComandoHoras * 3600_000);
        await wa.apagar(n.key);
        log.info({ chatId: n.chatId }, 'robô pausado nesta conversa (#pausar)');
        return;
    }
    if (comando === '#bot') {
        db.pausar(n.chatId, 0);
        db.bloquear(n.chatId, false);
        await wa.apagar(n.key);
        db.salvarMensagem(n.chatId, 'nota', 'A equipe devolveu a conversa para o robô.');
        log.info({ chatId: n.chatId }, 'robô de volta nesta conversa (#bot)');
        return;
    }
    db.salvarMensagem(n.chatId, 'humano', n.texto || `[${n.tipo}]`, n.id);
    const contato = db.contato(n.chatId);
    const ate = Date.now() + config.pausaHumanoMin * 60_000;
    if (contato.pausado_ate < ate) db.pausar(n.chatId, ate);
    clearTimeout(temporizadores.get(n.chatId));
    temporizadores.delete(n.chatId);
}

// Comandos do dono, mandados do celular pessoal dele para o número do restaurante
async function comandoDoDono(n) {
    const cmd = n.texto.trim().toLowerCase();
    if (cmd === '#pedidos') {
        const pedidos = db.pedidosDesde(Date.now() - 24 * 3600_000);
        if (!pedidos.length) return wa.enviar(n.responderPara, 'Nenhum pedido nas últimas 24h.');
        const total = pedidos.reduce((s, p) => s + (p.total || 0), 0);
        const linhas = pedidos.map((p) => textoPedido(p.id, {
            nome_cliente: p.nome_cliente, itens: p.itens, tipo: p.tipo, endereco: p.endereco, forma_pagamento: p.pagamento,
            troco_para: p.troco_para, taxa_entrega: p.taxa_entrega, total: p.total, observacoes: p.observacoes,
        }, p.telefone).replace('🛍️ *Novo pedido', '*Pedido'));
        await wa.enviar(n.responderPara, `📋 *${pedidos.length} pedido(s) nas últimas 24h* · ${reais(total)}\n\n${linhas.join('\n\n')}`);
        return true;
    }
    if (cmd === '#reset') {
        db.apagarHistorico(n.chatId);
        db.pausar(n.chatId, 0);
        await wa.enviar(n.responderPara, 'Histórico desta conversa apagado. A próxima mensagem começa do zero.');
        return true;
    }
    if (cmd === '#ajuda') {
        await wa.enviar(n.responderPara, [
            '*Comandos do dono* (mande daqui para o número do restaurante):',
            '• #pedidos – pedidos das últimas 24h',
            '• #reset – apaga o histórico desta conversa (para testar o robô do zero)',
            '',
            '*Na conversa de um cliente* (pelo celular do restaurante):',
            '• #pausar – robô fica quieto nessa conversa por 24h',
            '• #bot – devolve a conversa para o robô',
            'Se alguém responder pelo celular do restaurante, o robô fica quieto nessa conversa por 1h.',
        ].join('\n'));
        return true;
    }
    return false;
}

async function aoReceber(n) {
    if (n.fromMe) return mensagemDaEquipe(n);

    if (config.donoTelefone && n.telefone === config.donoTelefone && n.texto.startsWith('#')) {
        if (await comandoDoDono(n)) return;
    }

    const contato = db.registrarContato({ chatId: n.chatId, responderPara: n.responderPara, telefone: n.telefone, nomeWhatsapp: n.nomeWhatsapp });
    if (contato.bloqueado) return;

    // Enxurrada de mensagens: para de responder e avisa o dono uma vez
    const recentes = db.mensagensRecentes(n.chatId, Date.now() - 10 * 60_000);
    if (recentes >= config.limiteMensagens10min) {
        if (!avisoEnxurrada.has(n.chatId)) {
            avisoEnxurrada.set(n.chatId, true);
            db.pausar(n.chatId, Date.now() + 3600_000);
            await avisarDono(`🚫 Muitas mensagens seguidas de ${contato.nome || contato.nome_whatsapp || n.chatId}${n.telefone ? ` (wa.me/${n.telefone})` : ''}. O robô parou de responder essa conversa por 1h (#bot na conversa devolve).`);
            setTimeout(() => avisoEnxurrada.delete(n.chatId), 3600_000);
        }
        return;
    }

    let texto = n.texto;
    if (n.tipo === 'audio') {
        try {
            const buffer = await wa.baixarMidia(n.bruto);
            const formato = /mpeg|mp3/.test(n.audioMime || '') ? 'mp3' : /mp4|aac|m4a/.test(n.audioMime || '') ? 'm4a' : 'ogg';
            const transcricao = await transcrever(buffer, formato);
            texto = transcricao ? `[áudio] ${transcricao}` : '[o cliente mandou um áudio vazio]';
        } catch (e) {
            log.error({ err: e }, 'falha ao transcrever áudio');
            texto = '[o cliente mandou um áudio que não foi possível ouvir; peça, com gentileza, para escrever]';
        }
    } else if (n.tipo === 'imagem') {
        try {
            const buffer = await wa.baixarMidia(n.bruto);
            if (buffer.length <= 5 * 1024 * 1024) {
                const lista = imagensPendentes.get(n.chatId) || [];
                lista.push(`data:${n.imagemMime || 'image/jpeg'};base64,${buffer.toString('base64')}`);
                imagensPendentes.set(n.chatId, lista.slice(-3));
            }
        } catch (e) {
            log.error({ err: e }, 'falha ao baixar imagem');
        }
        texto = `[imagem]${n.texto ? ` ${n.texto}` : ''}`;
    } else if (n.tipo !== 'texto' && n.tipo !== 'localizacao') {
        texto = `[o cliente mandou ${n.tipo === 'figurinha' ? 'uma figurinha' : n.tipo === 'video' ? 'um vídeo' : n.tipo === 'contato' ? 'um contato' : 'um arquivo'}]${n.texto ? ` ${n.texto}` : ''}`;
    }

    const r = db.salvarMensagem(n.chatId, 'cliente', texto, n.id);
    if (!r.changes) return; // mensagem repetida
    await wa.lerMensagens([n.key]);

    if (db.contato(n.chatId).pausado_ate > Date.now()) return; // equipe atendendo
    agendarResposta(n.chatId);
}

wa = await iniciarWhatsApp({ log, aoReceber });

for (const sinal of ['SIGINT', 'SIGTERM']) {
    process.on(sinal, () => {
        log.info('encerrando');
        try { db.db.close(); } catch {}
        process.exit(0);
    });
}
