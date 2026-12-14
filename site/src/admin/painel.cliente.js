// Painel do restaurante. Sem bibliotecas; todo dado vindo do servidor entra como texto (textContent), nunca como HTML.
const BASE = location.pathname.endsWith('/') ? location.pathname : `${location.pathname}/`;
const $ = (id) => document.getElementById(id);
const DIAS = [['dom', 'Domingo'], ['seg', 'Segunda'], ['ter', 'Terça'], ['qua', 'Quarta'], ['qui', 'Quinta'], ['sex', 'Sexta'], ['sab', 'Sábado']];
const reais = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const quando = (ms) => ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–';
const haQuanto = (ms) => {
    if (!ms) return '–';
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return 'agora há pouco';
    if (s < 3600) return `há ${Math.round(s / 60)} min`;
    if (s < 86400) return `há ${Math.round(s / 3600)} h`;
    return `há ${Math.round(s / 86400)} dias`;
};

function el(tag, props = {}, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'classe') e.className = v;
        else if (k === 'texto') e.textContent = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) e.append(f instanceof Node ? f : String(f));
    return e;
}

let estado = null;
let abaAtual = 'inicio';
let conversaAberta = null;
let intervalo = null;

// ------------------------------------------------------------------ comunicação

async function api(rota, { metodo = 'GET', corpo } = {}) {
    const r = await fetch(`${BASE}api/${rota}`, {
        method: metodo,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: metodo === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Nativus': '1' },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    let dados = null;
    try { dados = await r.json(); } catch { /* sem corpo */ }
    if (r.status === 401 && rota !== 'entrar') { mostrarEntrar(rota === 'sessao' ? '' : 'Sua sessão terminou. Entre de novo.'); throw new Error('sessão'); }
    if (!r.ok) throw new Error(dados?.erro || `Erro ${r.status}`);
    return dados;
}

async function comando(acao, dados = {}) {
    const r = await api('comando', { metodo: 'POST', corpo: { acao, dados } });
    return r.dados;
}

let avisoTimer;
function avisar(texto, tipo = 'ok') {
    const a = $('aviso');
    a.textContent = texto;
    a.dataset.tipo = tipo;
    a.classList.add('aviso--visivel');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => a.classList.remove('aviso--visivel'), 4000);
}

function confirmar(titulo, texto, botao) {
    const d = $('confirmar');
    $('confirmar-titulo').textContent = titulo;
    $('confirmar-texto').textContent = texto;
    $('confirmar-sim').textContent = botao;
    d.returnValue = '';
    d.showModal();
    return new Promise((ok) => d.addEventListener('close', () => ok(d.returnValue === 'sim'), { once: true }));
}

async function comBotao(botao, fn) {
    if (botao.disabled) return;
    botao.disabled = true;
    botao.setAttribute('aria-busy', 'true');
    try { await fn(); } catch (e) { if (e.message !== 'sessão') avisar(e.message, 'erro'); }
    finally { botao.disabled = false; botao.removeAttribute('aria-busy'); }
}

// ------------------------------------------------------------------ login

function mostrarEntrar(msg = '') {
    clearInterval(intervalo);
    $('carregando').hidden = true;
    $('app').hidden = true;
    $('entrar').hidden = false;
    $('erro-entrar').textContent = msg;
    $('senha').value = '';
    $('codigo').value = '';
    $('senha').focus();
}

$('form-entrar').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = ev.submitter || ev.target.querySelector('button');
    const senha = $('senha').value;
    const codigo = $('codigo').value.replace(/\s/g, '');
    if (!senha || !/^\d{6}$/.test(codigo)) { $('erro-entrar').textContent = 'Preencha a senha e o código de 6 dígitos.'; return; }
    await comBotao(botao, async () => {
        try {
            await api('entrar', { metodo: 'POST', corpo: { senha, codigo } });
            $('senha').value = '';
            $('codigo').value = '';
            iniciarApp();
        } catch (e) {
            $('erro-entrar').textContent = e.message;
            $('codigo').value = '';
            $('codigo').focus();
        }
    });
});

// ------------------------------------------------------------------ abas

function abrirAba(nome) {
    abaAtual = nome;
    for (const b of document.querySelectorAll('.aba')) {
        if (b.dataset.aba === nome) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    for (const s of document.querySelectorAll('.secao')) s.hidden = s.id !== `aba-${nome}`;
    if (nome === 'conversas') carregarConversas();
    if (nome === 'pedidos') carregarPedidos();
    if (nome === 'restaurante') carregarRestaurante();
    if (nome === 'seguranca') carregarSeguranca();
    if (nome === 'whatsapp' || nome === 'inicio') atualizarEstado();
}
for (const b of document.querySelectorAll('.aba')) b.addEventListener('click', () => abrirAba(b.dataset.aba));

// ------------------------------------------------------------------ estado (início + WhatsApp)

const NOMES_WA = {
    conectado: 'Conectado', aguardando_qr: 'Esperando o QR code', aguardando_codigo: 'Esperando o código',
    conectando: 'Conectando…', reconectando: 'Reconectando…', desligado: 'Desligado', iniciando: 'Iniciando…',
};

async function atualizarEstado() {
    try {
        estado = await api('estado');
    } catch { return; }
    desenharInicio();
    if (abaAtual === 'whatsapp') desenharWhatsapp();
}

function desenharInicio() {
    const e = estado?.estado;
    const online = !!estado?.online;
    $('nome-restaurante').textContent = e?.restaurante?.nome || 'Restaurante';
    const selo = $('selo-robo');
    selo.textContent = online ? 'Robô online' : 'Robô offline';
    selo.dataset.estado = online ? 'ok' : 'erro';

    $('ini-ponte').textContent = online ? 'Online' : 'Offline';
    $('ini-ponte-desc').textContent = online
        ? `Conectado ${haQuanto(estado.conectadoEm)} · versão ${e?.versao || '?'}`
        : `Última conexão ${haQuanto(estado?.desconectadoEm || estado?.estadoEm)}. Confira a VM: ./scripts/bot.sh status`;

    const wa = e?.whatsapp;
    $('ini-whats').textContent = wa ? (NOMES_WA[wa.estado] || wa.estado) : '–';
    $('ini-whats-desc').textContent = wa?.numero ? `+${wa.numero}` : (wa?.erro || '');

    const ativo = e?.roboAtivo !== false;
    $('ini-robo').textContent = ativo ? 'Ligado' : 'Desligado: a equipe responde tudo';
    const b = $('alternar-robo');
    b.textContent = ativo ? 'Desligar atendimento automático' : 'Ligar atendimento automático';
    b.disabled = !online;

    $('ini-horario').textContent = e?.restaurante?.horario || '–';
    $('ini-modelo').textContent = e?.modelo ? `IA: ${e.modelo}` : '';

    const avisos = $('avisos');
    avisos.replaceChildren();
    if (!online) avisos.append(el('p', { classe: 'alerta', texto: 'O robô não está conectado ao painel. Os dados abaixo são da última vez que ele falou com o painel.' }));
    if (online && e && !e.iaConfigurada) avisos.append(el('p', { classe: 'alerta', texto: 'A chave do OpenRouter não está configurada no .env da VM: o robô não consegue responder.' }));
    if (online && e && !e.donoConfigurado) avisos.append(el('p', { classe: 'alerta', texto: 'DONO_TELEFONE vazio no .env: ninguém recebe os avisos de pedido.' }));
    if (online && wa && wa.estado !== 'conectado') avisos.append(el('p', { classe: 'alerta', texto: 'O WhatsApp não está conectado: abra a aba WhatsApp.' }));
}

$('alternar-robo').addEventListener('click', (ev) => comBotao(ev.currentTarget, async () => {
    const ativo = estado?.estado?.roboAtivo !== false;
    if (ativo && !(await confirmar('Desligar o atendimento automático?', 'O robô para de responder todos os clientes até você ligar de novo. As mensagens continuam chegando no celular do restaurante.', 'Desligar'))) return;
    await comando('robo_ativo', { ativo: !ativo });
    avisar(ativo ? 'Atendimento automático desligado.' : 'Atendimento automático ligado.');
    await atualizarEstado();
}));

function svgParaImagem(svg) {
    if (typeof svg !== 'string' || !/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(svg)) return null;
    const bytes = new TextEncoder().encode(svg);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return el('img', { src: `data:image/svg+xml;base64,${btoa(bin)}`, alt: 'QR code para conectar o WhatsApp', classe: 'qr', width: 264, height: 264 });
}

function desenharWhatsapp() {
    const caixa = $('wa-conteudo');
    const online = !!estado?.online;
    const wa = estado?.estado?.whatsapp;
    const partes = [];

    if (!online) {
        partes.push(el('p', { classe: 'alerta', texto: 'O robô está offline: não dá para conectar nem desconectar o WhatsApp agora.' }));
    } else if (!wa) {
        partes.push(el('p', { texto: 'Esperando o robô informar o estado…' }));
    } else if (wa.estado === 'conectado') {
        partes.push(
            el('p', { classe: 'valor', texto: `Conectado${wa.numero ? ` ao número +${wa.numero}` : ''}` }),
            el('p', { classe: 'apagado', texto: `Desde ${quando(wa.desde)}. O celular do restaurante continua funcionando normalmente.` }),
            el('button', { type: 'button', classe: 'botao botao--perigo', texto: 'Desconectar o WhatsApp', onclick: (ev) => comBotao(ev.currentTarget, async () => {
                if (!(await confirmar('Desconectar o WhatsApp?', 'O robô sai dos aparelhos conectados do número e para de atender. Conversas e pedidos ficam guardados. Para voltar, é preciso conectar de novo com QR code ou código.', 'Desconectar'))) return;
                await comando('whatsapp_desconectar');
                avisar('WhatsApp desconectado.');
                await atualizarEstado();
            }) }),
        );
    } else if (wa.estado === 'aguardando_qr' && wa.qrSvg) {
        const img = svgParaImagem(wa.qrSvg);
        partes.push(
            el('ol', { classe: 'passos' },
                el('li', { texto: 'No celular do restaurante, abra o WhatsApp.' }),
                el('li', { texto: 'Toque em Aparelhos conectados e depois em Conectar aparelho.' }),
                el('li', { texto: 'Aponte a câmera para o código abaixo. Ele muda a cada 20 segundos, sozinho.' })),
            img || el('p', { classe: 'erro', texto: 'QR code inválido.' }),
            botaoTrocarParaCodigo(),
        );
    } else if (wa.estado === 'aguardando_codigo' && wa.codigo) {
        partes.push(
            el('p', { classe: 'codigo-pareamento', texto: wa.codigo }),
            el('ol', { classe: 'passos' },
                el('li', { texto: 'No celular do restaurante: WhatsApp › Aparelhos conectados › Conectar aparelho.' }),
                el('li', { texto: 'Toque em "Conectar com número de telefone" e digite o código acima.' })),
            el('button', { type: 'button', classe: 'botao botao--leve', texto: 'Usar QR code em vez do código', onclick: (ev) => comBotao(ev.currentTarget, async () => {
                await comando('whatsapp_conectar', { modo: 'qr' });
                await atualizarEstado();
            }) }),
        );
    } else if (wa.estado === 'desligado') {
        partes.push(
            el('p', { texto: 'O WhatsApp está desligado. Escolha como conectar o número do restaurante:' }),
            el('div', { classe: 'linha' },
                el('button', { type: 'button', classe: 'botao botao--principal', texto: 'Conectar com QR code', onclick: (ev) => comBotao(ev.currentTarget, async () => {
                    await comando('whatsapp_conectar', { modo: 'qr' });
                    await atualizarEstado();
                }) })),
            formCodigo(),
        );
    } else {
        partes.push(el('p', { classe: 'valor', texto: NOMES_WA[wa.estado] || wa.estado }), el('p', { classe: 'apagado', texto: 'Atualiza sozinho em alguns segundos.' }));
    }
    if (online && wa?.erro) partes.push(el('p', { classe: 'erro', texto: wa.erro }));
    caixa.replaceChildren(...partes);
}

function formCodigo() {
    const input = el('input', { id: 'tel-codigo', inputmode: 'numeric', autocomplete: 'tel', maxlength: 16, placeholder: '55 + DDD + número' });
    return el('form', { classe: 'formulario formulario--estreito', onsubmit: (ev) => {
        ev.preventDefault();
        comBotao(ev.submitter, async () => {
            const telefone = input.value.replace(/\D/g, '');
            await comando('whatsapp_conectar', { modo: 'codigo', telefone });
            await atualizarEstado();
        });
    } },
    el('label', { for: 'tel-codigo', texto: 'Ou conectar com código: número do WhatsApp do restaurante' }),
    input,
    el('button', { type: 'submit', classe: 'botao', texto: 'Gerar código' }));
}

function botaoTrocarParaCodigo() {
    const det = el('details', { classe: 'detalhes' }, el('summary', { texto: 'Prefere digitar um código em vez de ler o QR?' }), formCodigo());
    return det;
}

// ------------------------------------------------------------------ conversas

const SITUACAO = { robo: 'Robô', equipe: 'Equipe', bloqueado: 'Bloqueado' };

async function carregarConversas() {
    const lista = $('lista-conversas');
    let conversas;
    try { conversas = await comando('conversas'); } catch (e) { lista.replaceChildren(el('li', { classe: 'erro', texto: e.message })); return; }
    if (!conversas?.length) { lista.replaceChildren(el('li', { classe: 'apagado', texto: 'Nenhuma conversa ainda.' })); return; }
    lista.replaceChildren(...conversas.map((c) => el('li', {},
        el('button', { type: 'button', classe: 'item', 'aria-current': conversaAberta === c.chatId ? 'true' : null, onclick: () => abrirConversa(c.chatId) },
            el('span', { classe: 'item__topo' },
                el('strong', { texto: c.nome || (c.telefone ? `+${c.telefone}` : 'Sem nome') }),
                el('span', { classe: 'selo', 'data-estado': c.situacao === 'robo' ? 'ok' : 'aviso', texto: SITUACAO[c.situacao] || c.situacao })),
            el('span', { classe: 'item__texto', texto: c.ultima || '' }),
            el('span', { classe: 'apagado', texto: haQuanto(c.atualizadoEm) })))));
}

const PAPEL = { cliente: 'Cliente', robo: 'Robô', humano: 'Equipe', nota: 'Registro' };

async function abrirConversa(chatId, dadosProntos) {
    conversaAberta = chatId;
    const caixa = $('conversa');
    let c = dadosProntos;
    if (!c) {
        caixa.replaceChildren(el('p', { classe: 'apagado', texto: 'Carregando…' }));
        try { c = await comando('conversa', { chatId }); } catch (e) { caixa.replaceChildren(el('p', { classe: 'erro', texto: e.message })); return; }
    }
    const acoes = el('div', { classe: 'linha' });
    if (c.situacao === 'robo') {
        acoes.append(el('button', { type: 'button', classe: 'botao', texto: 'Pausar o robô nesta conversa (24 h)', onclick: (ev) => comBotao(ev.currentTarget, async () => {
            const r = await comando('conversa_pausar', { chatId, horas: 24 });
            avisar('Robô pausado nesta conversa.');
            abrirConversa(chatId, r);
            carregarConversas();
        }) }));
    } else {
        acoes.append(el('button', { type: 'button', classe: 'botao botao--principal', texto: 'Devolver ao robô', onclick: (ev) => comBotao(ev.currentTarget, async () => {
            const r = await comando('conversa_robo', { chatId });
            avisar('Conversa devolvida ao robô.');
            abrirConversa(chatId, r);
            carregarConversas();
        }) }));
    }
    if (c.telefone && /^\d{10,15}$/.test(c.telefone)) {
        acoes.append(el('a', { classe: 'botao botao--leve', href: `https://wa.me/${c.telefone}`, target: '_blank', rel: 'noopener noreferrer', texto: 'Abrir no WhatsApp' }));
    }
    caixa.replaceChildren(
        el('div', { classe: 'conversa__topo' },
            el('h3', { texto: c.nome || (c.telefone ? `+${c.telefone}` : 'Conversa') }),
            el('p', { classe: 'apagado', texto: [c.telefone ? `+${c.telefone}` : null, c.endereco, c.situacao === 'equipe' && c.pausadoAte ? `robô pausado até ${quando(c.pausadoAte)}` : null].filter(Boolean).join(' · ') })),
        acoes,
        el('ol', { classe: 'mensagens' }, ...(c.mensagens || []).map((m) => el('li', { classe: `msg msg--${m.papel}` },
            el('span', { classe: 'msg__quem', texto: `${PAPEL[m.papel] || m.papel} · ${quando(m.criado_em)}` }),
            el('span', { classe: 'msg__texto', texto: m.texto })))),
    );
    const ultima = caixa.querySelector('.mensagens li:last-child');
    if (ultima) ultima.scrollIntoView({ block: 'nearest' });
}

// ------------------------------------------------------------------ pedidos

async function carregarPedidos() {
    const caixa = $('lista-pedidos');
    let pedidos;
    try { pedidos = await comando('pedidos', { horas: Number($('periodo').value) }); } catch (e) { caixa.replaceChildren(el('p', { classe: 'erro', texto: e.message })); $('resumo-pedidos').textContent = ''; return; }
    const total = pedidos.reduce((s, p) => s + (p.total || 0), 0);
    $('resumo-pedidos').textContent = `${pedidos.length} pedido${pedidos.length === 1 ? '' : 's'} · ${reais(total)}`;
    if (!pedidos.length) { caixa.replaceChildren(el('p', { classe: 'apagado', texto: 'Nenhum pedido no período.' })); return; }
    caixa.replaceChildren(...pedidos.map((p) => el('article', { classe: 'pedido' },
        el('div', { classe: 'pedido__topo' },
            el('strong', { texto: `#${p.id} · ${p.nome_cliente || 'Cliente'}` }),
            el('span', { classe: 'apagado', texto: quando(p.criado_em) })),
        el('ul', {}, ...(p.itens || []).map((i) => el('li', { texto: `${i.quantidade}× ${i.nome}${i.observacao ? ` (${i.observacao})` : ''} · ${reais(i.quantidade * i.preco_unitario)}` }))),
        el('p', { texto: p.tipo === 'entrega' ? `Entrega: ${p.endereco || '–'}` : 'Retirada no local' }),
        el('p', { texto: `Pagamento: ${p.pagamento || '–'}${p.troco_para ? ` (troco para ${p.troco_para})` : ''} · taxa ${reais(p.taxa_entrega)} · total ${reais(p.total)}` }),
        p.observacoes ? el('p', { classe: 'apagado', texto: `Obs.: ${p.observacoes}` }) : null,
        p.telefone ? el('a', { href: `https://wa.me/${p.telefone}`, target: '_blank', rel: 'noopener noreferrer', texto: `+${p.telefone}` }) : null)));
}
$('periodo').addEventListener('change', carregarPedidos);
$('atualizar-pedidos').addEventListener('click', (ev) => comBotao(ev.currentTarget, carregarPedidos));

// ------------------------------------------------------------------ restaurante

const horarios = $('r-horarios');
horarios.replaceChildren(...DIAS.map(([d, nome]) => el('div', {},
    el('label', { for: `h-${d}`, texto: nome }),
    el('input', { id: `h-${d}`, maxlength: 60, autocomplete: 'off', spellcheck: 'false' }))));

async function carregarRestaurante() {
    $('r-status').textContent = 'Carregando…';
    try {
        const r = await comando('restaurante_ler');
        $('r-nome').value = r.config.nome || '';
        $('r-assistente').value = r.config.assistente || '';
        $('r-fora').checked = r.config.pedidos_fora_do_horario === true;
        for (const [d] of DIAS) $(`h-${d}`).value = r.config.horarios?.[d] || 'fechado';
        $('r-info').value = r.informacoes || '';
        $('r-status').textContent = r.editadoNoPainel ? 'Versão editada pelo painel.' : 'Versão do repositório (ainda não editada pelo painel).';
    } catch (e) {
        $('r-status').textContent = e.message;
    }
    $('modelo').value = estado?.estado?.modelo || '';
}

$('form-restaurante').addEventListener('submit', (ev) => {
    ev.preventDefault();
    comBotao(ev.submitter, async () => {
        const config = {
            nome: $('r-nome').value, assistente: $('r-assistente').value, fuso: 'America/Sao_Paulo',
            pedidos_fora_do_horario: $('r-fora').checked,
            horarios: Object.fromEntries(DIAS.map(([d]) => [d, $(`h-${d}`).value.trim() || 'fechado'])),
        };
        await comando('restaurante_salvar', { config, informacoes: $('r-info').value });
        $('r-status').textContent = `Salvo às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`;
        avisar('Dados do restaurante salvos.');
        atualizarEstado();
    });
});

$('form-modelo').addEventListener('submit', (ev) => {
    ev.preventDefault();
    comBotao(ev.submitter, async () => {
        await comando('modelo_salvar', { modelo: $('modelo').value.trim() });
        $('m-status').textContent = 'Modelo trocado.';
        atualizarEstado();
    });
});

// ------------------------------------------------------------------ segurança

async function carregarSeguranca() {
    let s;
    try { s = await api('seguranca'); } catch (e) { return; }
    $('lista-sessoes').replaceChildren(...s.sessoes.map((x) => el('li', {},
        el('strong', { texto: x.id === s.atual ? 'Este aparelho' : 'Outro aparelho' }),
        ` · entrou ${quando(x.criada)} · usado ${haQuanto(x.usada)}`,
        el('span', { classe: 'apagado', texto: ` · ${x.ip || 'IP desconhecido'} · ${(x.agente || '').slice(0, 80)}` }))));
    $('registro').replaceChildren(...(s.registro.length ? s.registro.map((r) => el('li', { classe: r.ok ? '' : 'erro' },
        `${quando(r.em)} · ${r.acao}`, r.ip ? el('span', { classe: 'apagado', texto: ` · ${r.ip}` }) : null))
        : [el('li', { classe: 'apagado', texto: 'Nada registrado ainda.' })]));
}

$('sair-todas').addEventListener('click', (ev) => comBotao(ev.currentTarget, async () => {
    if (!(await confirmar('Sair de todos os aparelhos?', 'Todas as sessões do painel terminam, inclusive esta. Use se suspeitar que alguém entrou.', 'Sair de todos'))) return;
    await api('sair-de-todas', { metodo: 'POST', corpo: {} });
    mostrarEntrar('Todas as sessões foram encerradas.');
}));

$('sair').addEventListener('click', (ev) => comBotao(ev.currentTarget, async () => {
    await api('sair', { metodo: 'POST', corpo: {} });
    mostrarEntrar();
}));

// ------------------------------------------------------------------ início

function iniciarApp() {
    $('carregando').hidden = true;
    $('entrar').hidden = true;
    $('app').hidden = false;
    abrirAba('inicio');
    clearInterval(intervalo);
    intervalo = setInterval(() => {
        if (document.visibilityState !== 'visible' || $('app').hidden) return;
        if (abaAtual === 'inicio' || abaAtual === 'whatsapp') atualizarEstado();
    }, 3000);
}

(async () => {
    try {
        await api('sessao');
        iniciarApp();
    } catch (e) {
        if (e.message !== 'sessão') mostrarEntrar();
    }
})();
