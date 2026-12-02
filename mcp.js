import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

let clientPromise;
let toolsCache;

function authHeader() {
  const token = process.env.SABRE_MCP_TOKEN ?? '';
  if (!token) throw new Error('SABRE_MCP_TOKEN no está configurado en server/.env');
  return /^bearer\s/i.test(token) ? token : `Bearer ${token}`;
}

async function connect() {
  const client = new Client({ name: 'travel-assistant', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(
    new URL(process.env.SABRE_MCP_URL ?? 'https://mcp.cert.sabre.com/mcp'),
    // Correlation header lets callSabreAPI work without an explicit conversationId.
    { requestInit: { headers: { Authorization: authHeader(), 'Conversation-Id': `ta_${randomUUID()}` } } },
  );
  await client.connect(transport);
  return client;
}

export function getClient() {
  clientPromise ??= connect().catch((err) => {
    clientPromise = undefined;
    throw err;
  });
  return clientPromise;
}

export async function listTools() {
  if (toolsCache) return toolsCache;
  const client = await getClient();
  const { tools } = await client.listTools();
  toolsCache = tools;
  return tools;
}

export async function callTool(name, args) {
  const client = await getClient();
  try {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content ?? [])
      .map((c) => (c.type === 'text' ? c.text : JSON.stringify(c)))
      .join('\n');
    return { text, isError: Boolean(res.isError) };
  } catch (err) {
    clientPromise = undefined;
    throw err;
  }
}

/** Calls a Sabre REST endpoint through the MCP `callSabreAPI` tool and parses the JSON result. */
export async function callSabreAPI(fullPath, payload, conversationId) {
  const { text, isError } = await callTool('callSabreAPI', {
    fullPath,
    requestPayload: JSON.stringify(payload),
    ...(conversationId ? { conversationId } : {}),
  });
  const jsonStart = text.indexOf('{');
  let data;
  try {
    data = JSON.parse(jsonStart >= 0 ? text.slice(jsonStart) : text);
  } catch {
    data = { errors: [{ description: text }] };
  }
  return { data, isError };
}
