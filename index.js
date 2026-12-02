import express from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import { listTools, callTool, callSabreAPI } from './mcp.js';
import { TURN_ENDING_UI } from './prompt.js';
import { AGENTS, getAgent, isMutatingPath, toolsFor } from './agents.js';

const app = express();
app.use(express.json({ limit: '5mb' }));

const anthropic = new Anthropic();
const DEFAULT_MODEL = process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-5';
const MAX_TOKENS = Number(process.env.ANTHROPIC_MAX_TOKENS ?? 8192);
const PCC = process.env.DEFAULT_PCC ?? '9RR1';
const MAX_TOOL_CHARS = 250_000;

/** @type {Map<string, { agentId: string, history: any[], approved: boolean }>} */
const sessions = new Map();

async function getBooking(confirmationId) {
  const { data } = await callSabreAPI('/v1/trip/orders/getBooking', { confirmationId, targetPcc: PCC });
  return data;
}

app.get('/api/health', async (_req, res) => {
  try {
    const tools = await listTools();
    res.json({ ok: true, tools: tools.map((t) => t.name), model: DEFAULT_MODEL, pcc: PCC });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err.message ?? err) });
  }
});

app.get('/api/agents', (_req, res) => {
  res.json(Object.values(AGENTS).map((a) => ({ id: a.id, label: a.label, readOnly: a.readOnly })));
});

app.get('/api/booking/:id', async (req, res) => {
  try {
    res.json(await getBooking(req.params.id.toUpperCase()));
  } catch (err) {
    res.status(500).json({ errors: [{ description: String(err.message ?? err) }] });
  }
});

app.post('/api/booking/:id/cancel', async (req, res) => {
  try {
    const { data } = await callSabreAPI('/v1/trip/orders/cancelBooking', {
      confirmationId: req.params.id.toUpperCase(),
      targetPcc: PCC,
      cancelAll: true,
      retrieveBooking: true,
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ errors: [{ description: String(err.message ?? err) }] });
  }
});

/** Server-side guardrail: returns an error string if the call is not allowed for this agent/session. */
function guard(agent, session, name, args) {
  if (name !== 'callSabreAPI') return null;
  if (!isMutatingPath(args.fullPath)) return null;
  if (agent.readOnly) {
    return `BLOQUEADO: ${args.fullPath} modifica datos y la pestaña "${agent.label}" es de solo lectura. Indica al usuario que use la pestaña Posventa.`;
  }
  if (agent.requiresConfirmation && !session.approved) {
    return `BLOQUEADO: ${args.fullPath} requiere aprobación explícita del usuario. Llama primero a ui_request_confirmation con el detalle de las acciones.`;
  }
  return null;
}

app.post('/api/chat', async (req, res) => {
  const { sessionId = randomUUID(), message, agent: agentId, confirm } = req.body ?? {};
  if (!message) return res.status(400).json({ error: 'message requerido' });
  const agent = getAgent(agentId);

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  const send = (evt) => res.write(JSON.stringify(evt) + '\n');
  send({ type: 'session', sessionId, agent: agent.id });

  let session = sessions.get(sessionId);
  if (!session || session.agentId !== agent.id) {
    session = { agentId: agent.id, history: [], approved: false };
    sessions.set(sessionId, session);
  }
  // Approval is valid only for the turn in which the user confirmed.
  session.approved = confirm === true && agent.requiresConfirmation;
  const { history } = session;
  history.push({ role: 'user', content: message });

  try {
    const tools = toolsFor(agent, await listTools());
    const system = agent.systemPrompt();

    for (let step = 0; step < agent.maxSteps; step++) {
      const msg = await anthropic.messages.create({
        model: agent.model || DEFAULT_MODEL,
        max_tokens: MAX_TOKENS,
        system,
        messages: history,
        tools,
      });
      history.push({ role: 'assistant', content: msg.content });
      const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (text) send({ type: 'text', text });
      const toolUses = msg.content.filter((b) => b.type === 'tool_use');
      if (!toolUses.length) break;

      let endTurn = false;
      const toolResults = [];
      for (const call of toolUses) {
        const { name } = call;
        const args = call.input ?? {};
        let result;
        let isError = false;

        if (name.startsWith('ui_')) {
          if (name === 'ui_show_booking') {
            const booking = await getBooking(args.confirmationId);
            send({ type: 'booking', confirmationId: args.confirmationId, booking });
            result = 'Tarjeta de reserva mostrada.';
          } else {
            send({ type: 'ui', id: call.id, name, data: args });
            result = 'Mostrado al usuario. Espera su respuesta.';
          }
          if (TURN_ENDING_UI.has(name)) endTurn = true;
        } else {
          const blocked = guard(agent, session, name, args);
          if (blocked) {
            result = blocked;
            isError = true;
            send({ type: 'tool', id: call.id, name, status: 'blocked', fullPath: args.fullPath });
          } else {
            send({ type: 'tool', id: call.id, name, status: 'running', fullPath: args.fullPath });
            try {
              const out = await callTool(name, args);
              result = out.text.length > MAX_TOOL_CHARS ? out.text.slice(0, MAX_TOOL_CHARS) + '\n…[truncado]' : out.text;
              isError = out.isError;
              send({ type: 'tool', id: call.id, name, status: out.isError ? 'error' : 'done', fullPath: args.fullPath });
            } catch (err) {
              result = `Error: ${err.message ?? err}`;
              isError = true;
              send({ type: 'tool', id: call.id, name, status: 'error', fullPath: args.fullPath });
            }
          }
        }
        toolResults.push({ type: 'tool_result', tool_use_id: call.id, content: result, ...(isError ? { is_error: true } : {}) });
      }
      // Anthropic requires every tool_use to be answered in the next user message.
      history.push({ role: 'user', content: toolResults });
      if (endTurn) break;
    }
  } catch (err) {
    send({ type: 'error', error: String(err.message ?? err) });
  }
  session.approved = false;
  send({ type: 'done' });
  res.end();
});

app.delete('/api/chat/:sessionId', (req, res) => {
  sessions.delete(req.params.sessionId);
  res.json({ ok: true });
});

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => console.log(`Travel assistant API en http://localhost:${port}`));
