// Conexão com o WhatsApp (Baileys): login por QR code ou código de pareamento no terminal, reconexão automática
// e normalização das mensagens recebidas.
import makeWASocket, {
    Browsers, DisconnectReason, downloadMediaMessage, fetchLatestBaileysVersion,
    isJidBroadcast, isJidGroup, isJidNewsletter, isJidStatusBroadcast, useMultiFileAuthState,
} from 'baileys';
import qrcode from 'qrcode-terminal';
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
        imagemMime: c.imageMessage?.mimetype || null,
        bruto: m,
    };
}

/**
 * Conecta e mantém a conexão. `aoReceber(msgNormalizada)` é chamado para cada mensagem nova.
 * Devolve { enviar(jid, texto) -> id, apagar(key), digitando(jid, sim), lerMensagens(keys), baixarMidia(bruto) }.
 */
export async function iniciarWhatsApp({ log, aoReceber }) {
    const pastaAuth = join(config.dadosDir, 'auth');
    let sock;
    let tentativas = 0;
    let codigoPedido = false;
    const enviadosPeloRobo = new Set();

    async function conectar() {
        codigoPedido = false; // cada conexão nova pede um código novo (o anterior expira)
        const { state, saveCreds } = await useMultiFileAuthState(pastaAuth);
        const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
        sock = makeWASocket({
            version,
            auth: state,
            logger: log.child({ mod: 'baileys' }, { level: config.logLevel === 'debug' ? 'debug' : 'warn' }),
            browser: Browsers.ubuntu('Chrome'),
            markOnlineOnConnect: false,
            syncFullHistory: false,
            generateHighQualityLinkPreview: false,
        });
        sock.ev.on('creds.update', saveCreds);

        sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
            if (qr) {
                if (config.parearTelefone && !codigoPedido) {
                    codigoPedido = true;
                    try {
                        const codigo = await sock.requestPairingCode(config.parearTelefone);
                        console.log(`\n\n==> CÓDIGO DE PAREAMENTO: ${codigo}\n    No celular do restaurante: WhatsApp > Aparelhos conectados > Conectar aparelho >\n    Conectar com número de telefone, e digite o código. (Ele expira: se demorar, reinicie o robô.)\n`);
                    } catch (e) {
                        log.error({ err: e }, 'não consegui gerar o código de pareamento; use o QR code');
                        codigoPedido = false;
                    }
                } else if (!config.parearTelefone) {
                    console.log('\n==> Leia o QR code abaixo no celular do restaurante (WhatsApp > Aparelhos conectados > Conectar aparelho):');
                    qrcode.generate(qr, { small: true });
                }
            }
            if (connection === 'open') {
                tentativas = 0;
                log.info({ numero: digitos(sock.user?.id) }, '==> WhatsApp conectado');
            }
            if (connection === 'close') {
                const status = lastDisconnect?.error?.output?.statusCode;
                if (status === DisconnectReason.loggedOut) {
                    log.error('O WhatsApp desconectou este aparelho. Apagando o login: leia o QR code (ou use o código) de novo.');
                    rmSync(pastaAuth, { recursive: true, force: true });
                    codigoPedido = false;
                    setTimeout(conectar, 3000);
                    return;
                }
                tentativas++;
                const espera = status === DisconnectReason.restartRequired ? 500 : Math.min(60_000, 2000 * 2 ** Math.min(tentativas, 5));
                log.warn({ status, espera }, 'conexão caiu, reconectando');
                setTimeout(conectar, espera);
            }
        });

        sock.ev.on('messages.upsert', async ({ messages, type }) => {
            if (type !== 'notify') return; // 'append' = histórico e mensagens enviadas pelo próprio robô
            for (const m of messages) {
                let n;
                try {
                    n = normalizar(m);
                    if (!n) continue;
                    if (n.fromMe && enviadosPeloRobo.has(n.id)) continue;
                    await aoReceber(n);
                } catch (e) {
                    log.error({ err: e, id: m.key?.id }, 'erro ao tratar mensagem');
                }
            }
        });
    }

    await conectar();

    return {
        enviadoPeloRobo: (id) => enviadosPeloRobo.has(id),
        async enviar(jid, texto) {
            const r = await sock.sendMessage(jid, { text: texto });
            const id = r?.key?.id;
            if (id) {
                enviadosPeloRobo.add(id);
                if (enviadosPeloRobo.size > 5000) enviadosPeloRobo.delete(enviadosPeloRobo.values().next().value);
            }
            return id;
        },
        apagar: (key) => sock.sendMessage(key.remoteJid, { delete: key }).catch(() => {}),
        digitando: (jid, sim) => sock.sendPresenceUpdate(sim ? 'composing' : 'paused', jid).catch(() => {}),
        lerMensagens: (keys) => sock.readMessages(keys).catch(() => {}),
        baixarMidia: (bruto) => downloadMediaMessage(bruto, 'buffer', {}, { logger: log, reuploadRequest: sock.updateMediaMessage }),
    };
}
