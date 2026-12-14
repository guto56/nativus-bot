// Cabeçalhos de segurança e utilidades de criptografia (Web Crypto, sem dependências).

const BASE = {
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()',
};

// Landing: só arquivos do próprio site. Sem script de terceiros, sem fonte de fora, sem iframe.
const CSP_SITE = [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "media-src 'self'",
    "font-src 'self'", "connect-src 'self'", "manifest-src 'self'", "frame-ancestors 'none'", "base-uri 'none'",
    "form-action 'none'", 'upgrade-insecure-requests',
].join('; ');

// Painel: igual, e o QR code chega como imagem data: (SVG dentro de <img> não executa script).
const CSP_PAINEL = [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
    "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", 'upgrade-insecure-requests',
].join('; ');

export function comCabecalhos(resposta, { painel = false } = {}) {
    const r = new Response(resposta.body, resposta);
    for (const [k, v] of Object.entries(BASE)) r.headers.set(k, v);
    r.headers.set('Content-Security-Policy', painel ? CSP_PAINEL : CSP_SITE);
    r.headers.set('Referrer-Policy', painel ? 'no-referrer' : 'strict-origin-when-cross-origin');
    if (painel) {
        r.headers.set('Cache-Control', 'no-store');
        r.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    }
    r.headers.delete('Server');
    return r;
}

const enc = new TextEncoder();

export function aleatorio(bytes = 32) {
    return crypto.getRandomValues(new Uint8Array(bytes));
}
export const paraHex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const deHex = (h) => {
    if (!/^(?:[0-9a-f]{2})+$/i.test(h)) return null;
    return new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
};
export const paraB64url = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function sha256Hex(texto) {
    return paraHex(await crypto.subtle.digest('SHA-256', enc.encode(texto)));
}

function iguais(a, b) {
    if (a.byteLength !== b.byteLength) return false;
    return crypto.subtle.timingSafeEqual(a, b);
}

/** Confere a senha contra "pbkdf2$<iteracoes>$<salt base64>$<hash base64>" (gerado por scripts/configurar.mjs). */
export async function conferirSenha(senha, guardado) {
    const partes = String(guardado || '').split('$');
    if (partes.length !== 4 || partes[0] !== 'pbkdf2') return false;
    const iteracoes = Number(partes[1]);
    if (!Number.isInteger(iteracoes) || iteracoes < 50_000 || iteracoes > 100_000) return false; // limite do Workers: 100 mil
    const sal = deB64(partes[2]);
    const esperado = deB64(partes[3]);
    const chave = await crypto.subtle.importKey('raw', enc.encode(String(senha).normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iteracoes }, chave, esperado.length * 8));
    return iguais(bits, esperado);
}

function deBase32(s) {
    const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const limpo = String(s).toUpperCase().replace(/=+$/, '').replace(/\s/g, '');
    let bits = 0, valor = 0;
    const saida = [];
    for (const c of limpo) {
        const i = alfabeto.indexOf(c);
        if (i < 0) throw new Error('base32 inválido');
        valor = (valor << 5) | i;
        bits += 5;
        if (bits >= 8) { saida.push((valor >>> (bits - 8)) & 255); bits -= 8; }
    }
    return new Uint8Array(saida);
}

async function totpNoPasso(chave, passo) {
    const msg = new ArrayBuffer(8);
    new DataView(msg).setBigUint64(0, BigInt(passo));
    const h = new Uint8Array(await crypto.subtle.sign('HMAC', chave, msg));
    const o = h[h.length - 1] & 15;
    const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
    return String(n % 1_000_000).padStart(6, '0');
}

/** Código de 6 dígitos (RFC 6238, 30 s). Aceita o passo anterior e o seguinte (relógio do celular). Devolve o passo usado ou null. */
export async function conferirTotp(codigo, segredoBase32, agoraMs = Date.now()) {
    if (!/^\d{6}$/.test(String(codigo || ''))) return null;
    const chave = await crypto.subtle.importKey('raw', deBase32(segredoBase32), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const atual = Math.floor(agoraMs / 30_000);
    let achado = null;
    for (const passo of [atual - 1, atual, atual + 1]) {
        const esperado = await totpNoPasso(chave, passo);
        if (iguais(enc.encode(esperado), enc.encode(String(codigo))) && achado === null) achado = passo;
    }
    return achado;
}

export async function conferirHmacPonte(segredo, nonce, assinaturaHex) {
    const assinatura = deHex(String(assinaturaHex || ''));
    if (!assinatura || assinatura.length !== 32) return false;
    const chave = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    return crypto.subtle.verify('HMAC', chave, assinatura, enc.encode(`nativus-ponte:${nonce}`));
}
