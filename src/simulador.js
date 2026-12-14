// Conversa com o atendente no terminal, sem WhatsApp. Usa a mesma IA, o mesmo prompt e as mesmas ferramentas.
// Banco separado (dados/simulador.db): não mistura com as conversas reais.
//   npm run simular            (ou: ./scripts/bot.sh simular)
// Comandos: /reset apaga a conversa · /pedidos lista pedidos · /sair
import { createInterface } from 'node:readline/promises';
import { join } from 'node:path';
import pino from 'pino';
import { carregarRestaurante, config } from './config.js';
import { abrirBanco } from './db.js';
import { criarAtendimento, reais } from './atendimento.js';

const log = pino({ level: 'warn', base: undefined });
const db = abrirBanco(join(config.dadosDir, 'simulador.db'));
const chatId = '5500000000000@s.whatsapp.net';
db.registrarContato({ chatId, responderPara: chatId, telefone: '5500000000000', nomeWhatsapp: 'Cliente Teste' });

const cinza = (s) => `\x1b[90m${s}\x1b[0m`;
const verde = (s) => `\x1b[32m${s}\x1b[0m`;
const amarelo = (s) => `\x1b[33m${s}\x1b[0m`;

const rest = carregarRestaurante();
const atendimento = criarAtendimento({
    db,
    log,
    restaurante: () => carregarRestaurante(),
    async enviarCliente(id, texto) {
        db.salvarMensagem(id, 'robo', texto);
        console.log(`\n${verde(`${rest.assistente}:`)} ${texto}\n`);
    },
    async avisarDono(texto) {
        console.log(amarelo(`\n[aviso para o dono]\n${texto}\n`));
    },
});

console.log(cinza(`Simulador do ${rest.nome} · modelo ${config.openrouter.modelo}`));
console.log(cinza('Digite como se fosse o cliente. /reset apaga a conversa · /pedidos · /sair\n'));

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
rl.setPrompt('Você: ');
rl.prompt();
for await (const bruta of rl) {
    const linha = bruta.trim();
    if (!process.stdin.isTTY && linha) console.log(linha);
    if (linha === '/sair') break;
    if (linha === '/reset') {
        db.apagarHistorico(chatId);
        db.pausar(chatId, 0);
        db.db.prepare('UPDATE contatos SET nome = NULL, endereco = NULL WHERE chat_id = ?').run(chatId);
        console.log(cinza('Conversa apagada.\n'));
    } else if (linha === '/pedidos') {
        for (const p of db.pedidosDesde(0)) console.log(cinza(`#${p.id} ${p.nome_cliente} · ${p.tipo} · ${reais(p.total)}`));
    } else if (linha) {
        db.salvarMensagem(chatId, 'cliente', linha);
        if (db.contato(chatId).pausado_ate > Date.now()) {
            console.log(cinza('(conversa transferida para a equipe: o robô não responde. /reset para recomeçar)\n'));
        } else {
            await atendimento.responder(chatId);
        }
    }
    rl.prompt();
}
rl.close();
db.db.close();
