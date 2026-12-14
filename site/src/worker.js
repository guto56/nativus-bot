// Worker do site: landing estática + painel no caminho secreto + ponte com o robô.
import paginaPainel from './admin/painel.html';
import cssPainel from './admin/painel.css';
import jsPainel from './admin/painel.cliente.js';
import { ACOES, Ponte } from './ponte.js';
import { comCabecalhos } from './seguranca.js';

export { Ponte };

const COOKIE = '__Host-nativus';
const MAX_CORPO = 64 * 1024;

const json = (dados, status = 200, extra = {}) =>
    comCabecalhos(new Response(JSON.stringify(dados), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra } }), { painel: true });

const objeto = (env) => env.PONTE.get(env.PONTE.idFromName('principal'));

function lerCookie(request) {
    const c = request.headers.get('Cookie') || '';
    const m = c.match(/(?:^|;\s*)__Host-nativus=([A-Za-z0-9_-]{40,60})(?:;|$)/);
    return m ? m[1] : null;
}

function caminhoPainel(env) {
    const c = env.ADMIN_CAMINHO || '';
    return /^[a-z0-9]{20,64}$/.test(c) ? `/${c}` : null; // sem caminho válido, o painel não existe
}

async function corpoJson(request) {
    const tipo = request.headers.get('Content-Type') || '';
    if (!tipo.startsWith('application/json')) throw new Error('tipo');
    const tamanho = Number(request.headers.get('Content-Length') || 0);
    if (tamanho > MAX_CORPO) throw new Error('grande');
    const texto = await request.text();
    if (texto.length > MAX_CORPO) throw new Error('grande');
    return JSON.parse(texto || '{}');
}

// Pedido que muda algo: só do próprio painel (mesma origem + cabeçalho próprio, que outro site não consegue mandar sem CORS).
function mesmaOrigem(request, url) {
    return request.headers.get('Origin') === url.origin && request.headers.get('X-Nativus') === '1'
        && (request.headers.get('Sec-Fetch-Site') || 'same-origin') === 'same-origin';
}

async function api(request, env, url, rota) {
    const ponte = objeto(env);
    const ip = request.headers.get('CF-Connecting-IP') || null;

    if (request.method === 'POST' && !mesmaOrigem(request, url)) return json({ erro: 'origem recusada' }, 403);

    if (rota === 'entrar' && request.method === 'POST') {
        if (!env.ADMIN_SENHA_HASH || !env.ADMIN_TOTP) return json({ erro: 'painel não configurado' }, 503);
        let corpo;
        try { corpo = await corpoJson(request); } catch { return json({ erro: 'pedido inválido' }, 400); }
        const senha = typeof corpo.senha === 'string' ? corpo.senha.slice(0, 256) : '';
        const codigo = typeof corpo.codigo === 'string' ? corpo.codigo.replace(/\s/g, '').slice(0, 6) : '';
        const r = await ponte.entrar({ senha, codigo, ip, agente: request.headers.get('User-Agent') });
        if (r.bloqueado) return json({ erro: `Muitas tentativas. Tente de novo em ${r.esperarMin} min.` }, 429);
        if (!r.ok) {
            await new Promise((ok) => setTimeout(ok, 400 + Math.random() * 400));
            return json({ erro: 'Senha ou código incorretos.' }, 401);
        }
        return json({ ok: true }, 200, {
            'Set-Cookie': `${COOKIE}=${r.token}; Path=/; Max-Age=${r.maxIdadeS}; HttpOnly; Secure; SameSite=Strict`,
        });
    }

    const token = lerCookie(request);
    const sessao = token ? await ponte.sessao(token) : null;
    if (!sessao) return json({ erro: 'sessão expirada' }, 401, token ? { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` } : {});
    const quem = { ip };

    if (rota === 'sessao' && request.method === 'GET') return json({ ok: true, sessao: { id: sessao.id, criada: sessao.criada } });
    if (rota === 'estado' && request.method === 'GET') return json(await ponte.estado());
    if (rota === 'seguranca' && request.method === 'GET') return json({ ...(await ponte.seguranca()), atual: sessao.id });

    if (rota === 'sair' && request.method === 'POST') {
        await ponte.sair(token);
        return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
    }
    if (rota === 'sair-de-todas' && request.method === 'POST') {
        await ponte.sairDeTodas(quem);
        return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
    }
    if (rota === 'comando' && request.method === 'POST') {
        let corpo;
        try { corpo = await corpoJson(request); } catch { return json({ erro: 'pedido inválido' }, 400); }
        if (typeof corpo.acao !== 'string' || !Object.hasOwn(ACOES, corpo.acao)) return json({ erro: 'ação desconhecida' }, 400);
        const dados = corpo.dados && typeof corpo.dados === 'object' && !Array.isArray(corpo.dados) ? corpo.dados : {};
        const r = await ponte.comando(corpo.acao, dados, quem);
        return json(r, r.ok ? 200 : 502);
    }
    return json({ erro: 'não encontrado' }, 404);
}

async function painel(request, env, url, base) {
    const resto = url.pathname.slice(base.length);
    if (resto === '') return comCabecalhos(Response.redirect(`${url.origin}${base}/`, 302), { painel: true });
    if (resto.startsWith('/api/')) return api(request, env, url, resto.slice(5));
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ erro: 'método não permitido' }, 405);
    const arquivos = {
        '/': [paginaPainel, 'text/html; charset=utf-8'],
        '/painel.css': [cssPainel, 'text/css; charset=utf-8'],
        '/painel.js': [jsPainel, 'text/javascript; charset=utf-8'],
    };
    const a = arquivos[resto];
    if (!a) return naoEncontrado(request, env, url);
    return comCabecalhos(new Response(a[0], { headers: { 'Content-Type': a[1] } }), { painel: true });
}

async function naoEncontrado(request, env, url) {
    const r = await env.ASSETS.fetch(new Request(new URL('/404.html', url), { method: 'GET' }));
    return comCabecalhos(new Response(r.body, { status: 404, headers: r.headers }));
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        // Robô (VM da Oracle) se conectando: WebSocket de saída, autenticado por desafio no Durable Object.
        if (url.pathname === '/ponte/v1') return objeto(env).fetch(request);

        const base = caminhoPainel(env);
        if (base && (url.pathname === base || url.pathname.startsWith(`${base}/`))) return painel(request, env, url, base);

        if (request.method !== 'GET' && request.method !== 'HEAD') {
            return comCabecalhos(new Response('Método não permitido', { status: 405, headers: { Allow: 'GET, HEAD' } }));
        }
        return comCabecalhos(await env.ASSETS.fetch(request));
    },
};
