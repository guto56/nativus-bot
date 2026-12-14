// Aberto/fechado agora e próxima abertura, no fuso do restaurante.
import { DIAS, DIAS_NOME } from './config.js';

const FMT_CACHE = new Map();
function partes(data, fuso) {
    let f = FMT_CACHE.get(fuso);
    if (!f) {
        f = new Intl.DateTimeFormat('en-US', {
            timeZone: fuso, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        });
        FMT_CACHE.set(fuso, f);
    }
    const p = Object.fromEntries(f.formatToParts(data).map((x) => [x.type, x.value]));
    const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
    return { dia, ano: p.year, mes: p.month, diaMes: p.day, minutos: +p.hour * 60 + +p.minute, hora: `${p.hour}:${p.minute}` };
}

const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

export function statusHorario(rest, agora = new Date()) {
    const p = partes(agora, rest.fuso);
    const agoraTexto = `${DIAS_NOME[p.dia]}, ${p.diaMes}/${p.mes}/${p.ano}, ${p.hora}`;

    // Faixas de hoje e as de ontem que passam da meia-noite
    const ontem = (p.dia + 6) % 7;
    const candidatas = [
        ...rest.horarios[DIAS[p.dia]].map(([a, f]) => [a, f, p.minutos]),
        ...rest.horarios[DIAS[ontem]].filter(([, f]) => f > 1440).map(([a, f]) => [a, f, p.minutos + 1440]),
    ];
    const atual = candidatas.find(([a, f, m]) => m >= a && m < f);
    if (atual) {
        return { aberto: true, agoraTexto, texto: `ABERTO agora (fecha às ${hhmm(atual[1])})` };
    }

    // Próxima abertura nos próximos 7 dias
    for (let i = 0; i <= 7; i++) {
        const d = (p.dia + i) % 7;
        const faixa = rest.horarios[DIAS[d]].find(([a]) => i > 0 || a > p.minutos);
        if (faixa) {
            const quando = i === 0 ? 'hoje' : i === 1 ? 'amanhã' : DIAS_NOME[d];
            return { aberto: false, agoraTexto, texto: `FECHADO agora (abre ${quando} às ${hhmm(faixa[0])})` };
        }
    }
    return { aberto: false, agoraTexto, texto: 'FECHADO (sem horário de funcionamento cadastrado)' };
}
