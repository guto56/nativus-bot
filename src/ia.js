// Cliente do OpenRouter (API compatível com OpenAI): conversa com ferramentas e transcrição de áudio.
import { config } from './config.js';

async function chamar(corpo, { tentativas = 2 } = {}) {
    if (!config.openrouter.apiKey) throw new Error('OPENROUTER_API_KEY não definida no .env');
    let ultimoErro;
    for (let t = 1; t <= tentativas; t++) {
        try {
            const r = await fetch(`${config.openrouter.baseUrl}/chat/completions`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${config.openrouter.apiKey}`,
                    'Content-Type': 'application/json',
                    'X-Title': 'nativus-bot',
                },
                body: JSON.stringify(corpo),
                signal: AbortSignal.timeout(60_000),
            });
            const texto = await r.text();
            if (!r.ok) {
                const erro = new Error(`OpenRouter ${r.status}: ${texto.slice(0, 300)}`);
                erro.status = r.status;
                throw erro;
            }
            const json = JSON.parse(texto);
            if (json.error) throw new Error(`OpenRouter: ${JSON.stringify(json.error).slice(0, 300)}`);
            if (!json.choices?.[0]?.message) throw new Error(`OpenRouter: resposta sem choices: ${texto.slice(0, 300)}`);
            return json.choices[0].message;
        } catch (e) {
            ultimoErro = e;
            const temporario = !e.status || e.status === 429 || e.status >= 500;
            if (!temporario || t === tentativas) break;
            await new Promise((ok) => setTimeout(ok, 2000 * t));
        }
    }
    throw ultimoErro;
}

/**
 * Conversa com ferramentas. `executar(nome, args)` roda a ferramenta e devolve um objeto (vai para a IA como JSON).
 * Devolve o texto final da IA.
 */
export async function conversar({ mensagens, ferramentas, executar, maxRodadas = 5 }) {
    const msgs = [...mensagens];
    for (let rodada = 0; rodada < maxRodadas; rodada++) {
        const resposta = await chamar({
            model: config.openrouter.modelo,
            messages: msgs,
            tools: ferramentas,
            tool_choice: 'auto',
            temperature: 0.4,
            max_tokens: 900,
        });
        const chamadas = resposta.tool_calls || [];
        if (!chamadas.length) return (resposta.content || '').trim();

        msgs.push({ role: 'assistant', content: resposta.content || '', tool_calls: chamadas });
        for (const c of chamadas) {
            let resultado;
            try {
                const args = c.function.arguments ? JSON.parse(c.function.arguments) : {};
                resultado = await executar(c.function.name, args);
            } catch (e) {
                resultado = { erro: String(e.message || e) };
            }
            msgs.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(resultado) });
        }
    }
    throw new Error('A IA passou do limite de chamadas de ferramenta');
}

/** Transcreve um áudio (Buffer) com um modelo que aceita áudio. */
export async function transcrever(buffer, formato = 'ogg') {
    const resposta = await chamar({
        model: config.openrouter.modeloAudio,
        messages: [{
            role: 'user',
            content: [
                { type: 'text', text: 'Transcreva este áudio em português, exatamente como foi falado. Responda só com a transcrição, sem comentários.' },
                { type: 'input_audio', input_audio: { data: buffer.toString('base64'), format: formato } },
            ],
        }],
        temperature: 0,
        max_tokens: 1000,
    });
    return (resposta.content || '').trim();
}
