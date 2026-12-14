// Ponte com o painel (Cloudflare Worker): o robô ABRE uma conexão de saída (WebSocket) para o Worker.
// Nenhuma porta é aberta na VM. O Worker manda comandos por essa conexão e o robô responde.
//
// Segurança:
// - Só wss:// (TLS). O robô prova que conhece PONTE_SEGREDO respondendo um desafio aleatório com HMAC-SHA256
//   (o segredo nunca trafega e uma resposta não serve para outra conexão).
// - Só os comandos da lista `acoes` existem; cada um valida os próprios dados.
// - Mensagens grandes demais ou fora do formato são descartadas.
import { createHmac } from 'node:crypto';
import { config } from './config.js';

const MAX_MENSAGEM = 256 * 1024;

export function iniciarPonte({ log, acoes, estadoAtual }) {
    const { url, segredo } = config.ponte;
    if (!url || !segredo) {
        log.info('Ponte com o painel desligada (PONTE_URL ou PONTE_SEGREDO vazio).');
        return { avisarEstado() {} };
    }
    if (!url.startsWith('wss://') && !/^ws:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) {
        throw new Error('PONTE_URL precisa começar com wss:// (conexão criptografada)');
    }
    if (segredo.length < 32) throw new Error('PONTE_SEGREDO curto demais (mínimo 32 caracteres)');

    let ws = null;
    let autenticado = false;
    let tentativas = 0;
    let batimento = null;

    function enviar(obj) {
        if (ws && ws.readyState === WebSocket.OPEN && autenticado) ws.send(JSON.stringify(obj));
    }

    function conectar() {
        autenticado = false;
        try {
            ws = new WebSocket(url);
        } catch (e) {
            log.error({ err: e }, 'ponte: endereço inválido');
            return agendar();
        }
        ws.addEventListener('open', () => log.info('ponte: conectado ao painel, autenticando'));
        ws.addEventListener('message', async (ev) => {
            const bruto = typeof ev.data === 'string' ? ev.data : '';
            if (!bruto || bruto === 'pong' || bruto.length > MAX_MENSAGEM) return;
            let msg;
            try { msg = JSON.parse(bruto); } catch { return; }

            if (msg.t === 'desafio' && typeof msg.nonce === 'string' && msg.nonce.length >= 32 && msg.nonce.length <= 128) {
                const assinatura = createHmac('sha256', segredo).update(`nativus-ponte:${msg.nonce}`).digest('hex');
                ws.send(JSON.stringify({ t: 'auth', assinatura }));
                return;
            }
            if (msg.t === 'aceito') {
                autenticado = true;
                tentativas = 0;
                log.info('ponte: autenticado');
                enviar({ t: 'estado', estado: estadoAtual() });
                return;
            }
            if (msg.t === 'cmd' && autenticado && typeof msg.id === 'string' && msg.id.length <= 64 && typeof msg.acao === 'string') {
                const fn = Object.hasOwn(acoes, msg.acao) ? acoes[msg.acao] : null;
                if (!fn) return enviar({ t: 'resp', id: msg.id, ok: false, erro: 'ação desconhecida' });
                try {
                    const dados = await fn(msg.dados && typeof msg.dados === 'object' ? msg.dados : {});
                    enviar({ t: 'resp', id: msg.id, ok: true, dados: dados ?? null });
                } catch (e) {
                    log.warn({ acao: msg.acao, err: e.message }, 'ponte: comando recusado');
                    enviar({ t: 'resp', id: msg.id, ok: false, erro: String(e.message || e).slice(0, 300) });
                }
            }
        });
        ws.addEventListener('close', (ev) => {
            autenticado = false;
            clearInterval(batimento);
            if (ev.code === 4001) log.error('ponte: o painel recusou a autenticação. Confira PONTE_SEGREDO no .env e no Worker.');
            else log.warn({ code: ev.code }, 'ponte: conexão fechada');
            agendar();
        });
        ws.addEventListener('error', () => { /* o close vem em seguida */ });
        clearInterval(batimento);
        batimento = setInterval(() => { if (ws?.readyState === WebSocket.OPEN) ws.send('ping'); }, 25_000);
    }

    function agendar() {
        tentativas++;
        const espera = Math.min(60_000, 1000 * 2 ** Math.min(tentativas, 6)) + Math.floor(Math.random() * 1000);
        setTimeout(conectar, espera);
    }

    conectar();

    return {
        /** Manda o estado atual ao painel (chamado a cada mudança do WhatsApp ou do robô). */
        avisarEstado: () => enviar({ t: 'estado', estado: estadoAtual() }),
    };
}
