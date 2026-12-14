#!/usr/bin/env node
// Configura (ou troca) os segredos do painel e da ponte, sem que nenhum deles passe por chat, e-mail ou Git.
//
//   npm run configurar                 tudo: caminho secreto, senha, autenticador (2FA) e segredo da ponte
//   npm run configurar -- --so senha   só troca a senha   (também: caminho, totp, ponte)
//
// Precisa do wrangler autenticado: `npx wrangler login` (no computador com navegador) ou a variável
// CLOUDFLARE_API_TOKEN (token com permissão "Workers Scripts: Edit"), por exemplo no shell da Oracle.
//
// O que ele faz:
// 1. gera o caminho do painel (24 caracteres aleatórios), o segredo do autenticador e o segredo da ponte;
// 2. pede a senha duas vezes (não aparece na tela) e guarda só o hash PBKDF2-SHA256 (100 mil iterações, sal próprio);
// 3. mostra o QR code para o Google Authenticator / Authy / 1Password e confere um código antes de salvar;
// 4. envia os segredos ao Worker (wrangler secret bulk, por um arquivo temporário apagado em seguida);
// 5. se achar o .env do robô (../.env), grava PONTE_URL e PONTE_SEGREDO nele.
import { execFileSync } from 'node:child_process';
import { createHmac, pbkdf2Sync, randomBytes, randomInt } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

const AQUI = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_ROBO = resolve(AQUI, '..', '.env');
const NOME_WORKER = 'nativus-site';
const SITE_URL = (process.env.SITE_URL || 'https://nativus-site.hrycsngb42.workers.dev').replace(/\/$/, '');

const args = process.argv.slice(2);
const so = args.includes('--so') ? args[args.indexOf('--so') + 1] : null;
const partes = so ? [so] : ['caminho', 'senha', 'totp', 'ponte'];
if (partes.some((p) => !['caminho', 'senha', 'totp', 'ponte'].includes(p))) {
    console.error('Use --so caminho | senha | totp | ponte');
    process.exit(2);
}

function perguntar(texto, { oculto = false } = {}) {
    return new Promise((ok) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        if (oculto) {
            rl._writeToOutput = (s) => { if (s.includes(texto)) rl.output.write(texto); };
        }
        rl.question(texto, (r) => { rl.close(); if (oculto) process.stdout.write('\n'); ok(r); });
    });
}

const base32 = (buf) => {
    const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0, valor = 0, s = '';
    for (const b of buf) { valor = (valor << 8) | b; bits += 8; while (bits >= 5) { s += a[(valor >>> (bits - 5)) & 31]; bits -= 5; } }
    if (bits > 0) s += a[(valor << (5 - bits)) & 31];
    return s;
};
const totp = (segredoBuf, passo) => {
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(passo));
    const h = createHmac('sha1', segredoBuf).update(msg).digest();
    const o = h[h.length - 1] & 15;
    return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
};

function wrangler(argumentos, opcoes = {}) {
    return execFileSync('npx', ['--no-install', 'wrangler', ...argumentos], { cwd: AQUI, stdio: ['pipe', 'pipe', 'inherit'], encoding: 'utf8', ...opcoes });
}

// ---------------------------------------------------------------------------------------------

try {
    const quem = wrangler(['whoami']);
    if (/not authenticated|You are not/i.test(quem)) throw new Error();
} catch {
    console.error('O wrangler não está autenticado. Rode `npx wrangler login` ou defina CLOUDFLARE_API_TOKEN.');
    process.exit(1);
}

const segredos = {};
let caminho = null;
let ponteSegredo = null;

if (partes.includes('caminho')) {
    const alfabeto = 'abcdefghijklmnopqrstuvwxyz0123456789';
    caminho = Array.from({ length: 24 }, () => alfabeto[randomInt(alfabeto.length)]).join('');
    segredos.ADMIN_CAMINHO = caminho;
}

if (partes.includes('senha')) {
    for (;;) {
        const s1 = await perguntar('Nova senha do painel (mínimo 12 caracteres): ', { oculto: true });
        if (s1.length < 12) { console.log('Curta demais.'); continue; }
        if (/^(.)\1+$/.test(s1) || /^(1234|abcd|senha|password)/i.test(s1)) { console.log('Fácil demais.'); continue; }
        const s2 = await perguntar('Repita a senha: ', { oculto: true });
        if (s1 !== s2) { console.log('As senhas não conferem.'); continue; }
        const sal = randomBytes(16);
        const hash = pbkdf2Sync(s1.normalize('NFC'), sal, 100_000, 32, 'sha256');
        segredos.ADMIN_SENHA_HASH = `pbkdf2$100000$${sal.toString('base64')}$${hash.toString('base64')}`;
        break;
    }
}

if (partes.includes('totp')) {
    const buf = randomBytes(20);
    const secreto = base32(buf);
    const uri = `otpauth://totp/${encodeURIComponent('Painel do restaurante')}?secret=${secreto}&issuer=${encodeURIComponent('nativus')}&algorithm=SHA1&digits=6&period=30`;
    console.log('\nLeia este QR code no app autenticador (Google Authenticator, Authy, 1Password, Microsoft Authenticator):\n');
    console.log(await QRCode.toString(uri, { type: 'terminal', small: true }));
    console.log(`Se o QR não ler, digite esta chave no app: ${secreto.match(/.{1,4}/g).join(' ')}\n`);
    for (;;) {
        const c = (await perguntar('Digite o código de 6 dígitos que apareceu no app: ')).replace(/\s/g, '');
        const passo = Math.floor(Date.now() / 30_000);
        if ([passo - 1, passo, passo + 1].some((p) => totp(buf, p) === c)) break;
        console.log('Código não confere. Confira se o relógio do celular está certo e tente o próximo código.');
    }
    segredos.ADMIN_TOTP = secreto;
}

if (partes.includes('ponte')) {
    ponteSegredo = randomBytes(48).toString('hex');
    segredos.PONTE_SEGREDO = ponteSegredo;
}

// Envia ao Worker por arquivo temporário (permissão 600), apagado logo em seguida.
const pasta = mkdtempSync(join(tmpdir(), 'nativus-'));
const arquivo = join(pasta, 'segredos.json');
try {
    writeFileSync(arquivo, JSON.stringify(segredos), { mode: 0o600 });
    chmodSync(arquivo, 0o600);
    console.log(`\nEnviando ${Object.keys(segredos).join(', ')} para o Worker ${NOME_WORKER}…`);
    execFileSync('npx', ['--no-install', 'wrangler', 'secret', 'bulk', arquivo, '--name', NOME_WORKER], { cwd: AQUI, stdio: 'inherit' });
} finally {
    rmSync(pasta, { recursive: true, force: true });
}

if (ponteSegredo) {
    const url = `${SITE_URL.replace(/^https:/, 'wss:')}/ponte/v1`;
    if (existsSync(ENV_ROBO)) {
        let env = readFileSync(ENV_ROBO, 'utf8');
        const definir = (k, v) => { env = new RegExp(`^${k}=.*$`, 'm').test(env) ? env.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`) : `${env.trimEnd()}\n${k}=${v}\n`; };
        definir('PONTE_URL', url);
        definir('PONTE_SEGREDO', ponteSegredo);
        writeFileSync(ENV_ROBO, env, { mode: 0o600 });
        console.log(`\nPONTE_URL e PONTE_SEGREDO gravados em ${ENV_ROBO}. Reinicie o robô: ./scripts/bot.sh reiniciar`);
    } else {
        console.log('\nNo .env do robô (VM da Oracle), coloque estas duas linhas e reinicie (./scripts/bot.sh reiniciar):');
        console.log(`PONTE_URL=${url}`);
        console.log(`PONTE_SEGREDO=${ponteSegredo}`);
        console.log('(Não mande o PONTE_SEGREDO por chat ou e-mail: copie direto para o .env.)');
    }
}

if (caminho) {
    console.log(`\nEndereço do painel (guarde nos favoritos; não compartilhe):\n  ${SITE_URL}/${caminho}/\n`);
}
console.log('Pronto.');
