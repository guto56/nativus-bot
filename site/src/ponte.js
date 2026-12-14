// Durable Object "principal": a conexão do robô (WebSocket de saída da VM), as sessões do painel,
// a contagem de tentativas de login e o registro de ações. Um único lugar com estado, sem corrida entre requisições.
import { DurableObject } from 'cloudflare:workers';
import { aleatorio, conferirHmacPonte, conferirSenha, conferirTotp, paraB64url, paraHex, sha256Hex } from './seguranca.js';

const SESSAO_MAX_MS = 12 * 3600_000;      // vale no máximo 12 h
const SESSAO_OCIOSA_MS = 2 * 3600_000;    // ou 2 h sem uso
const FALHAS_IP = { max: 5, janela: 15 * 60_000 };
const FALHAS_GERAL = { max: 25, janela: 60 * 60_000 };
const COMANDO_TIMEOUT_MS = 25_000;
const MAX_MSG_BOT = 512 * 1024;

// O que o painel pode pedir ao robô. Qualquer outra coisa é recusada aqui, antes de sair da Cloudflare.
export const ACOES = {
    estado: { leitura: true },
    whatsapp_conectar: {},
    whatsapp_desconectar: {},
    robo_ativo: {},
    modelo_salvar: {},
    restaurante_ler: { leitura: true },
    restaurante_salvar: {},
    conversas: { leitura: true },
    conversa: { leitura: true },
    conversa_pausar: {},
    conversa_robo: {},
    pedidos: { leitura: true },
};

export class Ponte extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        this.pendentes = new Map();
        // "ping" do robô é respondido pela Cloudflare sem acordar o objeto.
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }

    // ------------------------------------------------------------ conexão do robô

    async fetch(request) {
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('esperado websocket', { status: 426 });
        if (!this.env.PONTE_SEGREDO || this.env.PONTE_SEGREDO.length < 32) return new Response('ponte não configurada', { status: 503 });

        // Fecha tentativas antigas que não se autenticaram.
        for (const ws of this.ctx.getWebSockets('bot')) {
            const a = ws.deserializeAttachment() || {};
            if (!a.auth && Date.now() - (a.criado || 0) > 15_000) ws.close(4002, 'sem autenticação');
        }
        if (this.ctx.getWebSockets('bot').length > 10) return new Response('muitas conexões', { status: 429 });

        const { 0: cliente, 1: servidor } = new WebSocketPair();
        this.ctx.acceptWebSocket(servidor, ['bot']);
        const nonce = paraHex(aleatorio(32));
        servidor.serializeAttachment({ nonce, auth: false, criado: Date.now() });
        servidor.send(JSON.stringify({ t: 'desafio', nonce }));
        return new Response(null, { status: 101, webSocket: cliente });
    }

    botConectado() {
        return this.ctx.getWebSockets('bot').find((ws) => ws.deserializeAttachment()?.auth) || null;
    }

    async webSocketMessage(ws, mensagem) {
        if (typeof mensagem !== 'string' || mensagem.length > MAX_MSG_BOT) return ws.close(1009, 'mensagem inválida');
        let m;
        try { m = JSON.parse(mensagem); } catch { return ws.close(1007, 'json inválido'); }
        const a = ws.deserializeAttachment() || {};

        if (!a.auth) {
            if (m.t !== 'auth' || !(await conferirHmacPonte(this.env.PONTE_SEGREDO, a.nonce, m.assinatura))) {
                await this.registrar('ponte: autenticação recusada', false);
                return ws.close(4001, 'recusado');
            }
            for (const outro of this.ctx.getWebSockets('bot')) {
                if (outro !== ws && outro.deserializeAttachment()?.auth) outro.close(4000, 'substituído por conexão nova');
            }
            ws.serializeAttachment({ ...a, auth: true, nonce: null, desde: Date.now() });
            ws.send(JSON.stringify({ t: 'aceito' }));
            await this.ctx.storage.put('bot:conectadoEm', Date.now());
            return;
        }

        if (m.t === 'estado' && m.estado && typeof m.estado === 'object') {
            await this.ctx.storage.put({ 'bot:estado': m.estado, 'bot:estadoEm': Date.now() });
        } else if (m.t === 'resp' && typeof m.id === 'string') {
            const p = this.pendentes.get(m.id);
            if (p) { this.pendentes.delete(m.id); clearTimeout(p.timer); p.resolver(m); }
        }
    }

    async webSocketClose(ws, codigo) {
        if (ws.deserializeAttachment()?.auth) await this.ctx.storage.put('bot:desconectadoEm', Date.now());
        try { ws.close(codigo === 1005 ? 1000 : codigo, 'fechado'); } catch {}
    }

    async webSocketError(ws) {
        try { ws.close(1011, 'erro'); } catch {}
    }

    // ------------------------------------------------------------ painel → robô

    async estado() {
        const [estado, estadoEm, conectadoEm, desconectadoEm] = await Promise.all([
            this.ctx.storage.get('bot:estado'), this.ctx.storage.get('bot:estadoEm'),
            this.ctx.storage.get('bot:conectadoEm'), this.ctx.storage.get('bot:desconectadoEm'),
        ]);
        const online = !!this.botConectado();
        return { online, estado: estado || null, estadoEm: estadoEm || null, conectadoEm: conectadoEm || null, desconectadoEm: desconectadoEm || null };
    }

    async comando(acao, dados, quem) {
        if (!Object.hasOwn(ACOES, acao)) return { ok: false, erro: 'ação desconhecida' };
        const ws = this.botConectado();
        if (!ws) return { ok: false, erro: 'O robô está offline (a VM ou o container não está conectado ao painel).' };
        const id = crypto.randomUUID();
        const resposta = await new Promise((resolver) => {
            const timer = setTimeout(() => { this.pendentes.delete(id); resolver({ ok: false, erro: 'O robô não respondeu a tempo.' }); }, COMANDO_TIMEOUT_MS);
            this.pendentes.set(id, { resolver, timer });
            ws.send(JSON.stringify({ t: 'cmd', id, acao, dados: dados ?? {} }));
        });
        if (!ACOES[acao].leitura) await this.registrar(`${acao}${resposta.ok ? '' : ` (falhou: ${String(resposta.erro).slice(0, 80)})`}`, resposta.ok, quem);
        if (acao !== 'estado' && resposta.ok && resposta.dados?.whatsapp) {
            await this.ctx.storage.put({ 'bot:estado': resposta.dados, 'bot:estadoEm': Date.now() });
        }
        return { ok: !!resposta.ok, dados: resposta.dados ?? null, erro: resposta.erro || null };
    }

    // ------------------------------------------------------------ login e sessões

    async entrar({ senha, codigo, ip, agente }) {
        const agora = Date.now();
        const chaveIp = `falhas:${await sha256Hex(ip || 'sem-ip')}`;
        const [porIp, geral] = await Promise.all([this.ctx.storage.get(chaveIp), this.ctx.storage.get('falhas:geral')]);
        const ativo = (f, lim) => f && agora - f.inicio < lim.janela ? f : { n: 0, inicio: agora };
        const fIp = ativo(porIp, FALHAS_IP);
        const fGeral = ativo(geral, FALHAS_GERAL);
        if (fIp.n >= FALHAS_IP.max || fGeral.n >= FALHAS_GERAL.max) {
            const ate = Math.max(fIp.n >= FALHAS_IP.max ? fIp.inicio + FALHAS_IP.janela : 0, fGeral.n >= FALHAS_GERAL.max ? fGeral.inicio + FALHAS_GERAL.janela : 0);
            return { ok: false, bloqueado: true, esperarMin: Math.ceil((ate - agora) / 60_000) };
        }

        const senhaOk = await conferirSenha(senha, this.env.ADMIN_SENHA_HASH);
        const passo = senhaOk ? await conferirTotp(codigo, this.env.ADMIN_TOTP, agora) : null;
        const ultimoPasso = (await this.ctx.storage.get('totp:ultimoPasso')) || 0;

        if (!senhaOk || passo === null || passo <= ultimoPasso) {
            await this.ctx.storage.put({ [chaveIp]: { n: fIp.n + 1, inicio: fIp.inicio }, 'falhas:geral': { n: fGeral.n + 1, inicio: fGeral.inicio } });
            await this.registrar('login recusado', false, { ip });
            return { ok: false };
        }

        const token = paraB64url(aleatorio(32));
        const sessao = { criada: agora, usada: agora, ip: ip || null, agente: String(agente || '').slice(0, 160) };
        await this.ctx.storage.put({ [`sessao:${await sha256Hex(token)}`]: sessao, 'totp:ultimoPasso': passo });
        await this.ctx.storage.delete(chaveIp);
        await this.registrar('login', true, { ip });
        return { ok: true, token, maxIdadeS: SESSAO_MAX_MS / 1000 };
    }

    async sessao(token) {
        if (typeof token !== 'string' || token.length < 40 || token.length > 60) return null;
        const chave = `sessao:${await sha256Hex(token)}`;
        const s = await this.ctx.storage.get(chave);
        const agora = Date.now();
        if (!s) return null;
        if (agora - s.criada > SESSAO_MAX_MS || agora - s.usada > SESSAO_OCIOSA_MS) {
            await this.ctx.storage.delete(chave);
            return null;
        }
        if (agora - s.usada > 60_000) await this.ctx.storage.put(chave, { ...s, usada: agora });
        return { ...s, id: chave.slice(7, 19) };
    }

    async sair(token) {
        if (typeof token === 'string') await this.ctx.storage.delete(`sessao:${await sha256Hex(token)}`);
    }

    async sairDeTodas(quem) {
        const sessoes = await this.ctx.storage.list({ prefix: 'sessao:' });
        await this.ctx.storage.delete([...sessoes.keys()]);
        await this.registrar('encerrou todas as sessões', true, quem);
    }

    async seguranca() {
        const agora = Date.now();
        const lista = [];
        for (const [chave, s] of await this.ctx.storage.list({ prefix: 'sessao:' })) {
            if (agora - s.criada > SESSAO_MAX_MS || agora - s.usada > SESSAO_OCIOSA_MS) { await this.ctx.storage.delete(chave); continue; }
            lista.push({ id: chave.slice(7, 19), criada: s.criada, usada: s.usada, ip: s.ip, agente: s.agente });
        }
        return { sessoes: lista, registro: (await this.ctx.storage.get('registro')) || [] };
    }

    async registrar(acao, ok, quem = {}) {
        const registro = (await this.ctx.storage.get('registro')) || [];
        registro.unshift({ em: Date.now(), acao, ok, ip: quem?.ip || null });
        await this.ctx.storage.put('registro', registro.slice(0, 200));
    }
}
