#!/usr/bin/env node
/**
 * The MCP server `claude` spawns (D-31).
 *
 * This process is deliberately, almost aggressively thin. It does no tiering, no
 * classification, and no policy of any kind — it asks the gateway which tools its
 * run may use, advertises them, and forwards every call back.
 *
 * That thinness is the design. This process shares a machine with attacker-authored
 * content and is the likeliest thing in the system to be subverted, so it is given
 * nothing worth subverting it for: no credentials, no tier logic, and no ability to
 * choose its own profile. The gateway looks the profile up from the run token.
 *
 * It uses the **low-level `Server` API rather than `McpServer`** for one concrete
 * reason: the low-level handlers speak plain JSON Schema, which is exactly what the
 * gateway already generates from each tool's Zod schema. `McpServer` wants Zod
 * objects from its own bundled Zod 3, which this project (on Zod 4) cannot supply —
 * and working around that by registering an empty schema shipped tools whose
 * parameters the model could not see, so it guessed at argument names and failed in
 * a loop until it hit the turn ceiling.
 *
 * Spawned via `--mcp-config` with `CLEO_RUN_TOKEN` and `CLEO_GATEWAY_URL` in its
 * environment. Never invoked by hand.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const token = process.env['CLEO_RUN_TOKEN'];
const gatewayUrl = process.env['CLEO_GATEWAY_URL'];

if (!token || !gatewayUrl) {
  // stderr, never stdout — stdout is the transport, and a stray byte corrupts it.
  process.stderr.write('cleo-mcp: CLEO_RUN_TOKEN and CLEO_GATEWAY_URL are required.\n');
  process.exit(2);
}

interface ToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

async function call<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${gatewayUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      // Bearer rather than a cookie: this is a machine caller and must not pick up
      // an ambient browser session even by accident.
      authorization: `Bearer ${token}`,
      origin: gatewayUrl!,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error((await res.text().catch(() => res.statusText)) || `gateway returned ${res.status}`);
  }
  return res.json() as Promise<T>;
}

const { tools } = await call<{ tools: ToolDescriptor[] }>('/api/mcp/tools', {});

const server = new Server(
  { name: 'cleo', version: '0.1.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  // The gateway's JSON Schema passes straight through, so the model sees the real
  // parameter names and constraints rather than having to guess at them.
  tools: tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema as { type: 'object' },
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    const { result } = await call<{ result: unknown }>('/api/mcp/invoke', {
      tool: name,
      input: args ?? {},
    });
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
  } catch (err) {
    // Returned as content rather than thrown: a refused tool is an outcome the
    // model should read and adapt to, not a transport failure to retry blindly.
    return {
      content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }],
      isError: true,
    };
  }
});

await server.connect(new StdioServerTransport());
