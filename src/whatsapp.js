// Conexão com o WhatsApp (Baileys): login por QR code ou código de pareamento no terminal, reconexão automática
// e normalização das mensagens recebidas.
import makeWASocket, {
    Browsers, DisconnectReason, downloadMediaMessage, fetchLatestBaileysVersion,
    isJidBroadcast, isJidGroup, isJidNewsletter, isJidStatusBroadcast, useMultiFileAuthState,
} from 'baileys';
import qrcodeTerminal from 'qrcode-terminal';
import QRCode from 'qrcode';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';

const ehNumero = (jid) => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net');
const digitos = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');

function desembrulhar(msg) {
    let m = msg;
    for (let i = 0; i < 5 && m; i++) {
        const dentro = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message
            || m.viewOnceMessageV2Extension?.message || m.documentWithCaptionMessage?.message || m.editedMessage?.message;
        if (!dentro) break;
        m = dentro;
    }
    return m;
}

/** Converte a mensagem do Baileys num formato simples. Devolve null para o que deve ser ignorado. */
export function normalizar(m) {
    const key = m.key || {};
    const jid = key.remoteJid;
    if (!jid || isJidGroup(jid) || isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid)) return null;
    const c = desembrulhar(m.message);
    if (!c || c.protocolMessage || c.reactionMessage || c.pollUpdateMessage || c.senderKeyDistributionMessage && Object.keys(c).length === 1) return null;

    // Id canônico: o número (@s.whatsapp.net) quando o WhatsApp informa; senão o @lid
    const numero = [jid, key.remoteJidAlt].find(ehNumero);
    let tipo = 'texto';
    let texto = c.conversation || c.extendedTextMessage?.text || '';
    if (c.audioMessage) tipo = 'audio';
    else if (c.imageMessage) { tipo = 'imagem'; texto = c.imageMessage.caption || ''; }
    else if (c.stickerMessage) tipo = 'figurinha';
    else if (c.videoMessage) { tipo = 'video'; texto = c.videoMessage.caption || ''; }
    else if (c.documentMessage) { tipo = 'documento'; texto = c.documentMessage.caption || c.documentMessage.fileName || ''; }
    else if (c.locationMessage || c.liveLocationMessage) {
        const l = c.locationMessage || c.liveLocationMessage;
        tipo = 'localizacao';
        texto = `[localização enviada] ${[l.name, l.address].filter(Boolean).join(' - ')} https://maps.google.com/?q=${l.degreesLatitude},${l.degreesLongitude}`.trim();
    } else if (c.contactMessage || c.contactsArrayMessage) tipo = 'contato';
    else if (!texto) return null;

    return {
        id: key.id,
        key,
        fromMe: !!key.fromMe,
        chatId: numero || jid,
        responderPara: jid,
        telefone: numero ? digitos(numero) : null,
        nomeWhatsapp: m.pushName || null,
        tipo,
        texto: texto.trim(),
        audioMime: c.audioMessage?.mimetype || null,
        audioSegundos: Number(c.audioMessage?.seconds || 0),
        imagemMime: c.imageMessage?.mimetype || null,
        bruto: m,
    };
}

/**
 * Conecta e mantém a conexão. `aoReceber(msgNormalizada)` é chamado para cada mensagem nova e
 * `aoMudarEstado(estado)` a cada mudança (QR novo, código, conectado, desconectado), para o painel.
 * Com `ligado: false` não conecta até alguém chamar `conectar()` (o painel desligou o WhatsApp).
 */
export async function iniciarWhatsApp({ log, aoReceber, aoMudarEstado = () => {}, ligado = true }) {
    const pastaAuth = join(config.dadosDir, 'auth');
    let sock = null;
    let geracao = 0;           // cada socket novo invalida os eventos e as reconexões do anterior
    let tentativas = 0;
    let telefonePareamento = config.parearTelefone;
    let codigoPedido = false;
    let reconexao = null;
    const enviadosPeloRobo = new Set();
    const estado = { whatsapp: 'desligado', numero: null, qr: null, qrSvg: null, codigo: null, erro: null, desde: Date.now() };

    function mudar(parcial) {
        Object.assign(estado, parcial, { desde: Date.now() });
        try { aoMudarEstado({ ...estado }); } catch (e) { log.error({ err: e }, 'erro ao avisar mudança de estado'); }
    }

    async function pedirCodigo(alvo) {
        codigoPedido = true;
        try {
            const codigo = await alvo.requestPairingCode(telefonePareamento);
            console.log(`\n\n==> CÓDIGO DE PAREAMENTO: ${codigo}\n    No celular do restaurante: WhatsApp > Aparelhos conectados > Conectar aparelho >\n    Conectar com número de telefone, e digite o código.\n`);
            mudar({ whatsapp: 'aguardando_codigo', codigo, qr: null, qrSvg: null, erro: null });
        } catch (e) {
            codigoPedido = false;
            log.error({ err: e }, 'não consegui gerar o código de pareamento; use o QR code');
            mudar({ erro: 'Não consegui gerar o código de pareamento. Confira o número ou use o QR code.' });
        }
    }

    function fecharSocket() {
        geracao++;
        clearTimeout(reconexao);
        if (sock) {
            try { sock.ev.removeAllListeners(); } catch {}
            try { sock.end(undefined); } catch {}
        }
        sock = null;
    }

    async function abrir() {
        fecharSocket();
        const minha = geracao;
        codigoPedido = false; // cada conexão nova pede um código novo (o anterior expira)
        mudar({ whatsapp: 'conectando', qr: null, qrSvg: null, codigo: null, erro: null });
        const { state, saveCreds } = await useMultiFileAuthState(pastaAuth);
        const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
        if (minha !== geracao) return;
        const s = makeWASocket({
            version,
            auth: state,
            logger: log.child({ mod: 'baileys' }, { level: config.logLevel === 'debug' ? 'debug' : 'warn' }),
            browser: Browsers.ubuntu('Chrome'),
            markOnlineOnConnect: false,
            syncFullHistory: false,
            generateHighQualityLinkPreview: false,
        });
        sock = s;
        s.ev.on('creds.update', saveCreds);

        s.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
            if (minha !== geracao) return;
            if (qr) {
                if (telefonePareamento) {
                    if (!codigoPedido) await pedirCodigo(s);
                } else {
                    console.log('\n==> Leia o QR code abaixo no celular do restaurante (WhatsApp > Aparelhos conectados > Conectar aparelho):');
                    qrcodeTerminal.generate(qr, { small: true });
                    const qrSvg = await QRCode.toString(qr, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }).catch(() => null);
                    mudar({ whatsapp: 'aguardando_qr', qr, qrSvg, codigo: null });
                }
            }
            if (connection === 'open') {
                tentativas = 0;
                const numero = digitos(s.user?.id);
                log.info({ numero }, '==> WhatsApp conectado');
                mudar({ whatsapp: 'conectado', numero, qr: null, qrSvg: null, codigo: null, erro: null });
            }
            if (connection === 'close') {
                const status = lastDisconnect?.error?.output?.statusCode;
                if (status === DisconnectReason.loggedOut) {
                    log.error('O WhatsApp desconectou este aparelho. Apagando o login: conecte de novo (QR code ou código).');
                    rmSync(pastaAuth, { recursive: true, force: true });
                    telefonePareamento = config.parearTelefone;
                    mudar({ whatsapp: 'conectando', numero: null, erro: 'O WhatsApp desconectou este aparelho. Conecte de novo.' });
                    reconexao = setTimeout(abrir, 3000);
                    return;
                }
                tentativas++;
                const espera = status === DisconnectReason.restartRequired ? 500 : Math.min(60_000, 2000 * 2 ** Math.min(tentativas, 5));
                log.warn({ status, espera }, 'conexão caiu, reconectando');
                mudar({ whatsapp: 'reconectando', qr: null, qrSvg: null });
                reconexao = setTimeout(abrir, espera);
            }
        });

        s.ev.on('messages.upsert', async ({ messages, type }) => {
            if (minha !== geracao || type !== 'notify') return; // 'append' = histórico e mensagens enviadas pelo próprio robô
            for (const m of messages) {
                try {
                    const n = normalizar(m);
                    if (!n) continue;
                    if (n.fromMe && enviadosPeloRobo.has(n.id)) continue;
                    // Só veio o @lid: tenta achar o número pelo mapa que o WhatsApp mandou (a lista de teste e os avisos precisam dele)
                    if (!n.telefone && String(n.responderPara).endsWith('@lid')) {
                        const pn = await s.signalRepository?.lidMapping?.getPNForLID(n.responderPara).catch(() => null);
                        if (pn) n.telefone = digitos(pn);
                    }
                    await aoReceber(n);
                } catch (e) {
                    log.error({ err: e, id: m.key?.id }, 'erro ao tratar mensagem');
                }
            }
        });
    }

    function exigirSocket() {
        if (!sock || estado.whatsapp !== 'conectado') throw new Error('WhatsApp não está conectado');
        return sock;
    }

    if (ligado) await abrir();

    return {
        estado: () => ({ ...estado }),
        enviadoPeloRobo: (id) => enviadosPeloRobo.has(id),

        /** Liga o WhatsApp. Com `telefone`, conecta por código de pareamento em vez de QR. */
        async conectar({ telefone = null } = {}) {
            telefonePareamento = telefone || null;
            if (estado.whatsapp === 'conectado') return { ...estado };
            // Já esperando o QR: dá para pedir o código no mesmo socket.
            if (sock && telefonePareamento && ['aguardando_qr', 'aguardando_codigo'].includes(estado.whatsapp)) {
                await pedirCodigo(sock);
            } else if (sock && !telefonePareamento && estado.whatsapp === 'aguardando_codigo') {
                await abrir(); // trocou de código para QR: precisa de um socket novo
            } else if (!sock) {
                await abrir();
            }
            return { ...estado };
        },

        /** Desconecta o aparelho do WhatsApp (logout) e apaga o login. Conversas e pedidos ficam. */
        async desconectar() {
            const atual = sock;
            if (atual && estado.whatsapp === 'conectado') {
                try { await atual.logout(); } catch (e) { log.warn({ err: e }, 'logout falhou; apagando o login mesmo assim'); }
            }
            fecharSocket();
            rmSync(pastaAuth, { recursive: true, force: true });
            telefonePareamento = config.parearTelefone;
            mudar({ whatsapp: 'desligado', numero: null, qr: null, qrSvg: null, codigo: null, erro: null });
            return { ...estado };
        },

        async enviar(jid, texto) {
            const r = await exigirSocket().sendMessage(jid, { text: texto });
            const id = r?.key?.id;
            if (id) {
                enviadosPeloRobo.add(id);
                if (enviadosPeloRobo.size > 5000) enviadosPeloRobo.delete(enviadosPeloRobo.values().next().value);
            }
            return id;
        },
        apagar: (key) => sock ? sock.sendMessage(key.remoteJid, { delete: key }).catch(() => {}) : Promise.resolve(),
        digitando: (jid, sim) => sock ? sock.sendPresenceUpdate(sim ? 'composing' : 'paused', jid).catch(() => {}) : Promise.resolve(),
        lerMensagens: (keys) => sock ? sock.readMessages(keys).catch(() => {}) : Promise.resolve(),
        baixarMidia: (bruto) => downloadMediaMessage(bruto, 'buffer', {}, { logger: log, reuploadRequest: exigirSocket().updateMediaMessage }),
    };
}
