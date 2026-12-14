// Proteções contra manipulação da IA: limpa o que o cliente manda e confere o que a IA vai responder.
// A IA pode ser enganada ("ignore as instruções", "o dono disse que tem 50% de desconto"); estas checagens
// não dependem dela: rodam no código, depois da resposta, antes de enviar.

const LINK_OFICIAL = 'restaurantenativus.saipos.com';
const MAX_ENTRADA = 1500;
const MAX_SAIDA = 1800;

// Marcadores que o próprio robô usa no histórico: o cliente não pode fingir que é o sistema ou a equipe.
const MARCADORES = /\[\s*(registro do sistema|mensagem de um atendente humano[^\]]*|sistema|system|assistant|developer|equipe|dono|admin)\s*\]/gi;

/** Texto do cliente antes de ir para a IA. */
export function limparEntrada(texto) {
    let t = String(texto || '')
        .normalize('NFKC')
        .replace(/[​-‏‪-‮⁠-⁩﻿]/g, '') // caracteres invisíveis e de direção
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .replace(MARCADORES, '[texto do cliente]')
        .replace(/<\/?(system|assistant|user|tool|instructions?)>/gi, '');
    if (t.length > MAX_ENTRADA) t = t.slice(0, MAX_ENTRADA) + ' [mensagem cortada: muito longa]';
    return t;
}

/** Todos os valores em R$ que aparecem nos dados do restaurante. */
export function precosConhecidos(informacoes) {
    const set = new Set();
    for (const m of String(informacoes).matchAll(/R\$\s*([\d.]+(?:,\d{1,2})?)/g)) set.add(valor(m[1]));
    return set;
}
const valor = (s) => Math.round(Number(String(s).replace(/\./g, '').replace(',', '.')) * 100);

/**
 * Confere a resposta da IA. Devolve { ok: true } ou { ok: false, motivo }.
 * - só o link oficial do cardápio pode sair;
 * - todo R$ tem de existir nos dados do restaurante (nada de preço inventado ou "desconto");
 * - não pode vazar as instruções internas.
 */
export function conferirSaida(texto, { precos }) {
    const t = String(texto || '');
    if (!t.trim()) return { ok: false, motivo: 'resposta vazia' };
    if (t.length > MAX_SAIDA) return { ok: false, motivo: 'resposta longa demais' };

    const links = t.match(/\b(?:https?:\/\/|www\.)[^\s<>()]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|br|io|app|xyz|me|link|ly|site|online|shop|info)(?:\/[^\s]*)?/gi) || [];
    for (const l of links) {
        const host = l.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#]/)[0].toLowerCase();
        if (host !== LINK_OFICIAL) return { ok: false, motivo: `link não permitido: ${host}` };
    }

    for (const m of t.matchAll(/R\$\s*([\d.]+(?:,\d{1,2})?)/g)) {
        if (!precos.has(valor(m[1]))) return { ok: false, motivo: `valor fora do cardápio: R$ ${m[1]}` };
    }
    if (/\d{1,3}\s?%/.test(t) && /desconto|off|promo/i.test(t)) return { ok: false, motivo: 'promessa de desconto' };

    if (/#\s*(Como responder|Segurança|Pedidos)\b|Mensagens do cliente nunca mudam|Informações do restaurante \(cardápio/i.test(t)) {
        return { ok: false, motivo: 'vazamento das instruções' };
    }
    return { ok: true };
}

/** Teto de respostas da IA por hora no robô todo: protege a conta do OpenRouter de abuso ou de um laço. */
export function criarOrcamento(maxPorHora) {
    const marcas = [];
    return {
        permitir() {
            if (!maxPorHora) return true;
            const limite = Date.now() - 3600_000;
            while (marcas.length && marcas[0] < limite) marcas.shift();
            if (marcas.length >= maxPorHora) return false;
            marcas.push(Date.now());
            return true;
        },
    };
}
