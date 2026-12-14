// Banco SQLite (embutido no Node, sem dependência nativa): contatos, mensagens e pedidos.
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { config } from './config.js';

export function abrirBanco(arquivo = join(config.dadosDir, 'bot.db')) {
    const db = new DatabaseSync(arquivo);
    db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS contatos (
            chat_id         TEXT PRIMARY KEY,         -- id canônico (número@s.whatsapp.net quando conhecido)
            responder_para  TEXT NOT NULL,            -- jid usado para enviar (pode ser @lid)
            telefone        TEXT,
            nome_whatsapp   TEXT,
            nome            TEXT,
            endereco        TEXT,
            pausado_ate     INTEGER NOT NULL DEFAULT 0, -- ms: robô quieto (humano atendendo ou #pausar)
            bloqueado       INTEGER NOT NULL DEFAULT 0,
            criado_em       INTEGER NOT NULL,
            atualizado_em   INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS mensagens (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            chat_id    TEXT NOT NULL,
            papel      TEXT NOT NULL CHECK (papel IN ('cliente', 'robo', 'humano', 'nota')),
            texto      TEXT NOT NULL,
            wa_id      TEXT,
            criado_em  INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS mensagens_chat ON mensagens (chat_id, id);
        CREATE UNIQUE INDEX IF NOT EXISTS mensagens_wa ON mensagens (wa_id) WHERE wa_id IS NOT NULL;

        CREATE TABLE IF NOT EXISTS pedidos (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            chat_id          TEXT NOT NULL,
            nome_cliente     TEXT,
            telefone         TEXT,
            itens            TEXT NOT NULL,   -- JSON
            tipo             TEXT NOT NULL,   -- entrega | retirada
            endereco         TEXT,
            pagamento        TEXT,
            troco_para       TEXT,
            taxa_entrega     REAL,
            total            REAL,
            observacoes      TEXT,
            status           TEXT NOT NULL DEFAULT 'novo',
            criado_em        INTEGER NOT NULL
        );
    `);

    // Bancos antigos: coluna com o motivo da pausa (humano, transferencia, comando, painel, enxurrada)
    const colunas = db.prepare('PRAGMA table_info(contatos)').all().map((c) => c.name);
    if (!colunas.includes('pausa_motivo')) db.exec("ALTER TABLE contatos ADD COLUMN pausa_motivo TEXT");

    const q = {
        contato: db.prepare('SELECT * FROM contatos WHERE chat_id = ?'),
        criarContato: db.prepare(`INSERT INTO contatos (chat_id, responder_para, telefone, nome_whatsapp, criado_em, atualizado_em)
                                  VALUES (?, ?, ?, ?, ?, ?)
                                  ON CONFLICT (chat_id) DO UPDATE SET
                                    responder_para = excluded.responder_para,
                                    telefone = COALESCE(excluded.telefone, contatos.telefone),
                                    nome_whatsapp = COALESCE(excluded.nome_whatsapp, contatos.nome_whatsapp),
                                    atualizado_em = excluded.atualizado_em`),
        pausar: db.prepare('UPDATE contatos SET pausado_ate = ?, pausa_motivo = ?, atualizado_em = ? WHERE chat_id = ?'),
        ultimaDoPapel: db.prepare('SELECT MAX(criado_em) AS t FROM mensagens WHERE chat_id = ? AND papel = ?'),
        bloquear: db.prepare('UPDATE contatos SET bloqueado = ?, atualizado_em = ? WHERE chat_id = ?'),
        dadosCliente: db.prepare(`UPDATE contatos SET nome = COALESCE(?, nome), endereco = COALESCE(?, endereco),
                                  atualizado_em = ? WHERE chat_id = ?`),
        salvarMsg: db.prepare('INSERT OR IGNORE INTO mensagens (chat_id, papel, texto, wa_id, criado_em) VALUES (?, ?, ?, ?, ?)'),
        msgPorWa: db.prepare('SELECT papel FROM mensagens WHERE wa_id = ?'),
        historico: db.prepare(`SELECT papel, texto, criado_em FROM (
                                 SELECT * FROM mensagens WHERE chat_id = ? AND criado_em >= ? ORDER BY id DESC LIMIT ?
                               ) ORDER BY id`),
        contarRecentes: db.prepare(`SELECT COUNT(*) AS n FROM mensagens WHERE chat_id = ? AND papel = 'cliente' AND criado_em >= ?`),
        apagarHistorico: db.prepare('DELETE FROM mensagens WHERE chat_id = ?'),
        criarPedido: db.prepare(`INSERT INTO pedidos (chat_id, nome_cliente, telefone, itens, tipo, endereco, pagamento, troco_para,
                                   taxa_entrega, total, observacoes, criado_em)
                                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
        pedidosDesde: db.prepare('SELECT * FROM pedidos WHERE criado_em >= ? ORDER BY id'),
        conversas: db.prepare(`SELECT c.chat_id, c.telefone, c.nome, c.nome_whatsapp, c.pausado_ate, c.bloqueado, c.atualizado_em,
                                      (SELECT texto FROM mensagens m WHERE m.chat_id = c.chat_id ORDER BY id DESC LIMIT 1) AS ultima,
                                      (SELECT papel FROM mensagens m WHERE m.chat_id = c.chat_id ORDER BY id DESC LIMIT 1) AS ultimo_papel
                               FROM contatos c ORDER BY c.atualizado_em DESC LIMIT ?`),
        mensagensDaConversa: db.prepare(`SELECT papel, texto, criado_em FROM (
                                           SELECT * FROM mensagens WHERE chat_id = ? ORDER BY id DESC LIMIT ?
                                         ) ORDER BY id`),
        tocarContato: db.prepare('UPDATE contatos SET atualizado_em = ? WHERE chat_id = ?'),
    };

    const agora = () => Date.now();

    return {
        db,
        contato: (chatId) => q.contato.get(chatId),
        registrarContato({ chatId, responderPara, telefone = null, nomeWhatsapp = null }) {
            q.criarContato.run(chatId, responderPara, telefone, nomeWhatsapp, agora(), agora());
            return q.contato.get(chatId);
        },
        pausar: (chatId, ate, motivo = 'comando') => q.pausar.run(ate, ate ? motivo : null, agora(), chatId),
        ultimaDoPapel: (chatId, papel) => q.ultimaDoPapel.get(chatId, papel)?.t || 0,
        bloquear: (chatId, sim) => q.bloquear.run(sim ? 1 : 0, agora(), chatId),
        salvarDadosCliente: (chatId, { nome = null, endereco = null }) => q.dadosCliente.run(nome, endereco, agora(), chatId),
        salvarMensagem(chatId, papel, texto, waId = null) {
            const r = q.salvarMsg.run(chatId, papel, texto, waId, agora());
            if (r.changes) q.tocarContato.run(agora(), chatId);
            return r;
        },
        conversas: (limite = 50) => q.conversas.all(limite),
        mensagensDaConversa: (chatId, limite = 80) => q.mensagensDaConversa.all(chatId, limite),
        papelDaMensagem: (waId) => q.msgPorWa.get(waId)?.papel,
        historico: (chatId, desdeMs, max) => q.historico.all(chatId, desdeMs, max),
        mensagensRecentes: (chatId, desdeMs) => q.contarRecentes.get(chatId, desdeMs).n,
        apagarHistorico: (chatId) => q.apagarHistorico.run(chatId),
        criarPedido(p) {
            const r = q.criarPedido.run(p.chatId, p.nomeCliente, p.telefone, JSON.stringify(p.itens), p.tipo, p.endereco,
                p.pagamento, p.trocoPara, p.taxaEntrega, p.total, p.observacoes, agora());
            return Number(r.lastInsertRowid);
        },
        pedidosDesde: (ms) => q.pedidosDesde.all(ms).map((p) => ({ ...p, itens: JSON.parse(p.itens) })),
    };
}
