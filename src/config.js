// Configuração: variáveis de ambiente (.env) + dados do restaurante (pasta restaurante/).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function env(nome, padrao) {
    const v = process.env[nome];
    return v === undefined || v === '' ? padrao : v;
}

function soDigitos(s) {
    return String(s || '').replace(/\D/g, '');
}

export const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
export const DIAS_NOME = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

// "10:30-15:00 18:00-22:30" -> [[630, 900], [1080, 1350]] (minutos do dia)
function lerFaixas(texto, dia) {
    if (!texto || /fechado/i.test(texto)) return [];
    return texto.trim().split(/\s+/).map((faixa) => {
        const m = faixa.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
        if (!m) throw new Error(`Horário inválido (${dia}): "${faixa}". Use HH:MM-HH:MM, separado por espaço, ou "fechado".`);
        const abre = +m[1] * 60 + +m[2];
        let fecha = +m[3] * 60 + +m[4];
        if (fecha <= abre) fecha += 24 * 60; // passa da meia-noite (ex.: 18:00-01:00)
        return [abre, fecha];
    });
}

// O painel salva uma cópia editada em dados/restaurante; sem ela, vale a pasta restaurante/ do repositório.
export function pastaRestaurante() {
    const editada = join(config.dadosDir, 'restaurante');
    if (existsSync(join(editada, 'config.json')) && existsSync(join(editada, 'informacoes.md'))) return editada;
    return env('RESTAURANTE_DIR', join(ROOT, 'restaurante'));
}

export function validarRestaurante(cfg, informacoes) {
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error('config inválida');
    const texto = (v, max) => {
        if (v === undefined || v === null) return undefined;
        if (typeof v !== 'string' || v.length > max) throw new Error('texto inválido ou longo demais');
        return v.trim();
    };
    const limpo = {
        nome: texto(cfg.nome, 80) || 'Restaurante',
        assistente: texto(cfg.assistente, 40) || 'Assistente',
        fuso: texto(cfg.fuso, 60) || 'America/Sao_Paulo',
        pedidos_fora_do_horario: cfg.pedidos_fora_do_horario === true,
        horarios: {},
    };
    try { new Intl.DateTimeFormat('pt-BR', { timeZone: limpo.fuso }); } catch { throw new Error(`fuso inválido: ${limpo.fuso}`); }
    for (const dia of DIAS) {
        const h = texto(cfg.horarios?.[dia], 60) || 'fechado';
        lerFaixas(h, dia); // lança erro se o formato estiver errado
        limpo.horarios[dia] = h;
    }
    if (typeof informacoes !== 'string' || !informacoes.trim()) throw new Error('as informações do restaurante estão vazias');
    if (informacoes.length > 30_000) throw new Error('as informações passam de 30 mil caracteres');
    return { cfg: limpo, informacoes: informacoes.replace(/\r\n/g, '\n') };
}

export function salvarRestaurante(cfg, informacoes) {
    const v = validarRestaurante(cfg, informacoes);
    const pasta = join(config.dadosDir, 'restaurante');
    mkdirSync(pasta, { recursive: true });
    const gravar = (nome, conteudo) => {
        const tmp = join(pasta, `.${nome}.tmp`);
        writeFileSync(tmp, conteudo);
        renameSync(tmp, join(pasta, nome));
    };
    gravar('config.json', JSON.stringify(v.cfg, null, 2) + '\n');
    gravar('informacoes.md', v.informacoes.trim() + '\n');
    return carregarRestaurante(pasta);
}

export function lerArquivosRestaurante() {
    const pasta = pastaRestaurante();
    return {
        config: JSON.parse(readFileSync(join(pasta, 'config.json'), 'utf8')),
        informacoes: readFileSync(join(pasta, 'informacoes.md'), 'utf8'),
        editadoNoPainel: pasta === join(config.dadosDir, 'restaurante'),
    };
}

export function carregarRestaurante(pasta = pastaRestaurante()) {
    const cfg = JSON.parse(readFileSync(join(pasta, 'config.json'), 'utf8'));
    const informacoes = readFileSync(join(pasta, 'informacoes.md'), 'utf8').trim();
    const horarios = {};
    for (const dia of DIAS) horarios[dia] = lerFaixas(cfg.horarios?.[dia], dia);
    return {
        nome: cfg.nome || 'Restaurante',
        assistente: cfg.assistente || 'Assistente',
        fuso: cfg.fuso || 'America/Sao_Paulo',
        pedidosForaDoHorario: cfg.pedidos_fora_do_horario !== false,
        horariosTexto: cfg.horarios || {},
        horarios,
        informacoes,
    };
}

export const config = {
    root: ROOT,
    dadosDir: env('DADOS_DIR', join(ROOT, 'dados')),
    openrouter: {
        apiKey: env('OPENROUTER_API_KEY', ''),
        baseUrl: env('OPENROUTER_BASE_URL', 'https://openrouter.ai/api/v1').replace(/\/$/, ''),
        modelo: env('MODELO_IA', 'openai/gpt-4.1-mini'),
        modeloAudio: env('MODELO_AUDIO', 'google/gemini-2.5-flash'),
    },
    donoTelefone: soDigitos(env('DONO_TELEFONE', '')),
    parearTelefone: soDigitos(env('PAREAR_TELEFONE', '')),
    // Modo de teste: se tiver números aqui, o robô só responde a eles (separados por vírgula)
    numerosTeste: env('NUMEROS_TESTE', '').split(',').map(soDigitos).filter(Boolean),
    agruparMs: Number(env('AGRUPAR_SEGUNDOS', '6')) * 1000,
    pausaHumanoMin: Number(env('PAUSA_HUMANO_MINUTOS', '30')),
    retomarSemRespostaMin: Number(env('RETOMAR_SEM_RESPOSTA_MINUTOS', '10')),
    pausaComandoHoras: Number(env('PAUSA_COMANDO_HORAS', '24')),
    pausaTransferenciaMin: Number(env('PAUSA_TRANSFERENCIA_MINUTOS', '30')),
    historicoHoras: Number(env('HISTORICO_HORAS', '24')),
    historicoMax: Number(env('HISTORICO_MAX_MENSAGENS', '40')),
    maxRespostasHora: Number(env('MAX_RESPOSTAS_HORA', '300')),
    audioMaxSegundos: Number(env('AUDIO_MAX_SEGUNDOS', '120')),
    limiteMensagens10min: Number(env('LIMITE_MENSAGENS_10MIN', '30')),
    logLevel: env('LOG_LEVEL', 'info'),
    ponte: {
        url: env('PONTE_URL', ''),
        segredo: env('PONTE_SEGREDO', ''),
    },
};

mkdirSync(config.dadosDir, { recursive: true });

/** Variantes de um número do Brasil com e sem o 9 do celular (o WhatsApp de contas antigas usa o número sem o 9). */
export function variantesTelefone(t) {
    const d = soDigitos(t);
    const v = new Set([d]);
    if (/^55\d{2}9\d{8}$/.test(d)) v.add(d.slice(0, 4) + d.slice(5));
    if (/^55\d{2}\d{8}$/.test(d)) v.add(d.slice(0, 4) + '9' + d.slice(4));
    return v;
}

/** Fora do modo de teste, todos podem; nele, só os números da lista. */
export function numeroPermitido(telefone) {
    if (!config.numerosTeste.length) return true;
    if (!telefone) return false;
    const vs = variantesTelefone(telefone);
    return config.numerosTeste.some((n) => [...variantesTelefone(n)].some((x) => vs.has(x)));
}

export function donoJid() {
    return config.donoTelefone ? `${config.donoTelefone}@s.whatsapp.net` : null;
}

// Estado que o painel muda e que sobrevive a reinícios: WhatsApp ligado, robô respondendo, modelo da IA.
const ARQ_ESTADO = () => join(config.dadosDir, 'estado.json');
export function lerEstado() {
    const padrao = { whatsappLigado: true, roboAtivo: true, modelo: null };
    try { return { ...padrao, ...JSON.parse(readFileSync(ARQ_ESTADO(), 'utf8')) }; } catch { return padrao; }
}
export function salvarEstado(parcial) {
    const novo = { ...lerEstado(), ...parcial };
    const tmp = ARQ_ESTADO() + '.tmp';
    writeFileSync(tmp, JSON.stringify(novo, null, 2));
    renameSync(tmp, ARQ_ESTADO());
    return novo;
}
