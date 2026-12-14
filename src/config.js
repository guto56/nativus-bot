// Configuração: variáveis de ambiente (.env) + dados do restaurante (pasta restaurante/).
import { readFileSync, mkdirSync } from 'node:fs';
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
        if (!m) throw new Error(`Horário inválido em restaurante/config.json (${dia}): "${faixa}". Use HH:MM-HH:MM.`);
        const abre = +m[1] * 60 + +m[2];
        let fecha = +m[3] * 60 + +m[4];
        if (fecha <= abre) fecha += 24 * 60; // passa da meia-noite (ex.: 18:00-01:00)
        return [abre, fecha];
    });
}

export function carregarRestaurante(pasta = env('RESTAURANTE_DIR', join(ROOT, 'restaurante'))) {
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
    agruparMs: Number(env('AGRUPAR_SEGUNDOS', '6')) * 1000,
    pausaHumanoMin: Number(env('PAUSA_HUMANO_MINUTOS', '60')),
    pausaComandoHoras: Number(env('PAUSA_COMANDO_HORAS', '24')),
    pausaTransferenciaMin: Number(env('PAUSA_TRANSFERENCIA_MINUTOS', '30')),
    historicoHoras: Number(env('HISTORICO_HORAS', '24')),
    historicoMax: Number(env('HISTORICO_MAX_MENSAGENS', '40')),
    limiteMensagens10min: Number(env('LIMITE_MENSAGENS_10MIN', '30')),
    logLevel: env('LOG_LEVEL', 'info'),
};

mkdirSync(config.dadosDir, { recursive: true });

export function donoJid() {
    return config.donoTelefone ? `${config.donoTelefone}@s.whatsapp.net` : null;
}
