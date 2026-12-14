// Ponto de entrada: liga WhatsApp + banco + atendimento.
import pino from 'pino';
import { readFileSync } from 'node:fs';
import { limparEntrada } from './protecao.js';
import { carregarRestaurante, config, donoJid, numeroPermitido, lerArquivosRestaurante, lerEstado, salvarEstado, salvarRestaurante } from './config.js';
import { statusHorario } from './horario.js';
import { iniciarPonte } from './ponte.js';
import { abrirBanco } from './db.js';
import { criarAtendimento, reais, textoPedido } from './atendimento.js';
import { transcrever } from './ia.js';
import { iniciarWhatsApp } from './whatsapp.js';

const VERSAO = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const iniciadoEm = Date.now();
const log = pino({ level: config.logLevel, base: undefined, timestamp: pino.stdTimeFunctions.isoTime });

if (!config.openrouter.apiKey) log.warn('OPENROUTER_API_KEY vazia: o robô vai conectar, mas não vai conseguir responder.');
if (config.numerosTeste.length) log.warn({ numeros: config.numerosTeste }, 'MODO DE TESTE: o robô só responde a estes números (NUMEROS_TESTE no .env)');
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

let persistido = lerEstado();
if (persistido.modelo) config.openrouter.modelo = persistido.modelo;

const db = abrirBanco();
const temporizadores = new Map(); // chatId -> agrupamento de mensagens picadas
const filas = new Map();          // chatId -> promessa (uma resposta por vez por conversa)
const imagensPendentes = new Map();
const avisoEnxurrada = new Map();
const retomadas = new Map();    // chatId -> volta automática se a equipe não responder o cliente

let wa;

async function avisarDono(texto) {
    const jid = donoJid();
    if (!jid || !wa) return;
    try {
        await wa.enviar(jid, texto);
    } catch (e) {
        log.warn({ err: e.message }, 'não consegui avisar o dono');
    }
}

const atendimento = criarAtendimento({
    db,
    restaurante,
    log,
    avisarDono,
    async enviarCliente(chatId, texto, { mesmoPausado = false } = {}) {
        const contato = db.contato(chatId);
        // A equipe pode ter respondido enquanto a IA pensava: aí o robô não manda nada.
        if (!mesmoPausado && contato.pausado_ate > Date.now() && contato.pausa_motivo !== 'transferencia') {
            log.info({ chatId }, 'resposta descartada: a equipe assumiu a conversa');
            return;
        }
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
            if (!persistido.roboAtivo || !contato || contato.bloqueado || contato.pausado_ate > Date.now()) return;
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

// A equipe assumiu a conversa, mas o cliente escreveu e ninguém respondeu: depois de alguns minutos o robô volta
// sozinho e responde. Só para pausas da equipe (humano) ou da transferência; #pausar e o painel continuam valendo.
function agendarRetomada(chatId, motivo) {
    if (!config.retomarSemRespostaMin || !['humano', 'transferencia'].includes(motivo)) return;
    if (retomadas.has(chatId)) return;
    const desde = Date.now();
    retomadas.set(chatId, setTimeout(() => {
        retomadas.delete(chatId);
        const c = db.contato(chatId);
        if (!c || c.bloqueado || !persistido.roboAtivo) return;
        if (c.pausado_ate > Date.now() && !['humano', 'transferencia'].includes(c.pausa_motivo)) return; // virou #pausar/painel
        if (db.ultimaDoPapel(chatId, 'humano') >= desde) return; // a equipe respondeu nesse meio-tempo
        db.pausar(chatId, 0);
        db.salvarMensagem(chatId, 'nota', `A equipe não respondeu em ${config.retomarSemRespostaMin} min: o robô voltou a atender.`);
        log.info({ chatId }, 'robô voltou sozinho: cliente sem resposta da equipe');
        agendarResposta(chatId);
    }, config.retomarSemRespostaMin * 60_000));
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
    // Pausa "deslizante": cada resposta da equipe empurra a volta do robô. Não encurta um #pausar mais longo.
    if (contato.pausado_ate < ate) db.pausar(n.chatId, ate, 'humano');
    clearTimeout(temporizadores.get(n.chatId));
    temporizadores.delete(n.chatId);
    clearTimeout(retomadas.get(n.chatId));
    retomadas.delete(n.chatId);
    log.info({ chatId: n.chatId, ate: new Date(ate).toISOString() }, 'equipe respondeu: robô quieto nesta conversa');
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

    if (!numeroPermitido(n.telefone)) {
        log.info({ telefone: n.telefone, chat: n.chatId }, 'modo de teste: número fora da lista, ignorado');
        return;
    }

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
            db.pausar(n.chatId, Date.now() + 3600_000, 'enxurrada');
            await avisarDono(`🚫 Muitas mensagens seguidas de ${contato.nome || contato.nome_whatsapp || n.chatId}${n.telefone ? ` (wa.me/${n.telefone})` : ''}. O robô parou de responder essa conversa por 1h (#bot na conversa devolve).`);
            setTimeout(() => avisoEnxurrada.delete(n.chatId), 3600_000);
        }
        return;
    }

    let texto = limparEntrada(n.texto);
    if (n.tipo === 'audio' && n.audioSegundos > config.audioMaxSegundos) {
        texto = `[o cliente mandou um áudio de ${n.audioSegundos} s, longo demais para ouvir; peça para mandar um áudio curto ou escrever]`;
    } else if (n.tipo === 'audio') {
        try {
            const buffer = await wa.baixarMidia(n.bruto);
            const formato = /mpeg|mp3/.test(n.audioMime || '') ? 'mp3' : /mp4|aac|m4a/.test(n.audioMime || '') ? 'm4a' : 'ogg';
            const transcricao = await transcrever(buffer, formato);
            texto = transcricao ? `[áudio] ${limparEntrada(transcricao)}` : '[o cliente mandou um áudio vazio]';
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
        texto = `[imagem]${n.texto ? ` ${limparEntrada(n.texto)}` : ''}`;
    } else if (n.tipo !== 'texto' && n.tipo !== 'localizacao') {
        texto = `[o cliente mandou ${n.tipo === 'figurinha' ? 'uma figurinha' : n.tipo === 'video' ? 'um vídeo' : n.tipo === 'contato' ? 'um contato' : 'um arquivo'}]${n.texto ? ` ${limparEntrada(n.texto)}` : ''}`;
    }

    const r = db.salvarMensagem(n.chatId, 'cliente', texto, n.id);
    if (!r.changes) return; // mensagem repetida
    await wa.lerMensagens([n.key]);

    if (!persistido.roboAtivo) return; // robô desligado no painel: a equipe responde tudo
    const atual = db.contato(n.chatId);
    if (atual.pausado_ate > Date.now()) { // equipe atendendo
        agendarRetomada(n.chatId, atual.pausa_motivo);
        return;
    }
    agendarResposta(n.chatId);
}

// ---------------------------------------------------------------- painel (ponte com a Cloudflare)

let ponte = null;

function estadoAtual() {
    const w = wa ? wa.estado() : { whatsapp: 'iniciando' };
    const rest = restauranteAtual;
    return {
        versao: VERSAO,
        iniciadoEm,
        agora: Date.now(),
        roboAtivo: persistido.roboAtivo,
        modelo: config.openrouter.modelo,
        iaConfigurada: !!config.openrouter.apiKey,
        donoConfigurado: !!config.donoTelefone,
        whatsapp: { estado: w.whatsapp, numero: w.numero, qrSvg: w.qrSvg, codigo: w.codigo, erro: w.erro, desde: w.desde },
        restaurante: { nome: rest.nome, horario: statusHorario(rest).texto },
    };
}

const texto = (v, max, nome) => {
    if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error(`${nome} inválido`);
    return v.trim();
};
const inteiro = (v, min, max, nome) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${nome} deve ser um número entre ${min} e ${max}`);
    return n;
};
const contatoExistente = (chatId) => {
    const id = texto(chatId, 120, 'conversa');
    const c = db.contato(id);
    if (!c) throw new Error('conversa não encontrada');
    return c;
};
const situacao = (c) => c.bloqueado ? 'bloqueado' : c.pausado_ate > Date.now() ? 'equipe' : 'robo';

const acoes = {
    estado: () => estadoAtual(),

    async whatsapp_conectar({ modo, telefone }) {
        if (modo !== 'qr' && modo !== 'codigo') throw new Error('modo inválido');
        let tel = null;
        if (modo === 'codigo') {
            tel = String(telefone || '').replace(/\D/g, '');
            if (tel.length < 12 || tel.length > 13 || !tel.startsWith('55')) throw new Error('Use o número com 55 + DDD (12 ou 13 dígitos)');
        }
        persistido = salvarEstado({ whatsappLigado: true });
        await wa.conectar({ telefone: tel });
        return estadoAtual();
    },

    async whatsapp_desconectar() {
        persistido = salvarEstado({ whatsappLigado: false });
        await wa.desconectar();
        return estadoAtual();
    },

    robo_ativo({ ativo }) {
        if (typeof ativo !== 'boolean') throw new Error('ativo deve ser verdadeiro ou falso');
        persistido = salvarEstado({ roboAtivo: ativo });
        log.info({ ativo }, 'robô ligado/desligado pelo painel');
        ponte?.avisarEstado();
        return estadoAtual();
    },

    modelo_salvar({ modelo }) {
        const m = texto(modelo, 100, 'modelo');
        if (!/^[a-z0-9._-]+\/[a-z0-9._:-]+$/i.test(m)) throw new Error('modelo inválido (formato empresa/modelo, como no OpenRouter)');
        persistido = salvarEstado({ modelo: m });
        config.openrouter.modelo = m;
        return estadoAtual();
    },

    restaurante_ler: () => lerArquivosRestaurante(),

    restaurante_salvar({ config: cfg, informacoes }) {
        restauranteAtual = salvarRestaurante(cfg, informacoes);
        log.info('dados do restaurante atualizados pelo painel');
        return lerArquivosRestaurante();
    },

    conversas() {
        return db.conversas(60).map((c) => ({
            chatId: c.chat_id, telefone: c.telefone, nome: c.nome || c.nome_whatsapp || null,
            situacao: situacao(c), pausadoAte: c.pausado_ate || null, atualizadoEm: c.atualizado_em,
            ultima: c.ultima ? c.ultima.slice(0, 140) : null, ultimoPapel: c.ultimo_papel,
        }));
    },

    conversa({ chatId }) {
        const c = contatoExistente(chatId);
        return {
            chatId: c.chat_id, telefone: c.telefone, nome: c.nome || c.nome_whatsapp || null, endereco: c.endereco,
            situacao: situacao(c), pausadoAte: c.pausado_ate || null,
            mensagens: db.mensagensDaConversa(c.chat_id, 80),
        };
    },

    conversa_pausar({ chatId, horas }) {
        const c = contatoExistente(chatId);
        db.pausar(c.chat_id, Date.now() + inteiro(horas, 1, 168, 'horas') * 3600_000, 'painel');
        clearTimeout(temporizadores.get(c.chat_id));
        temporizadores.delete(c.chat_id);
        return acoes.conversa({ chatId: c.chat_id });
    },

    conversa_robo({ chatId }) {
        const c = contatoExistente(chatId);
        db.pausar(c.chat_id, 0);
        db.bloquear(c.chat_id, false);
        db.salvarMensagem(c.chat_id, 'nota', 'A equipe devolveu a conversa para o robô (painel).');
        return acoes.conversa({ chatId: c.chat_id });
    },

    pedidos({ horas = 24 }) {
        const h = inteiro(horas, 1, 24 * 31, 'horas');
        return db.pedidosDesde(Date.now() - h * 3600_000).reverse();
    },
};

wa = await iniciarWhatsApp({
    log,
    aoReceber,
    aoMudarEstado: () => ponte?.avisarEstado(),
    ligado: persistido.whatsappLigado,
});
if (!persistido.whatsappLigado) log.info('WhatsApp desligado pelo painel: conecte de novo pelo painel.');

ponte = iniciarPonte({ log, acoes, estadoAtual });

for (const sinal of ['SIGINT', 'SIGTERM']) {
    process.on(sinal, () => {
        log.info('encerrando');
        try { db.db.close(); } catch {}
        process.exit(0);
    });
}
