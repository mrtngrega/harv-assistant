import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { SERVER_PORT } from '@harv/shared';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { McpStdioServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { DESKTOP_SERVER } from '../safety/desktop.ts';
import type { harvServer } from './chatTools.ts';

/**
 * Harv's own tools in a chat's Claude Code view (docs/PLAN.md §6ah). The view is a program of its own, so it reaches
 * them over MCP on this server's local port, with a token made at each start that only its config file holds.
 *
 * It gets all of them (the user, 2026-12-25: "claude code has his own gate so that doesn't matter, it should have all
 * the functionalities harv has"): Claude Code's own permissions decide there, not Harv's gate. Left out is only what
 * means nothing in it: grants for Harv's gate, opening or reading the view itself, and commands of Harv's side of the chat. format_drive keeps its card.
 */
export const NOT_IN_VIEW: ReadonlySet<string> = new Set(['allow', 'disallow', 'claude_code', 'claude_code_read', 'run_command']);
/** Allowed there without a question: they look, note or make something. The rest Claude Code asks about by the user's mode. */
const NO_QUESTION = [
  ...['plan_usage', 'remember', 'recall', 'list_chats', 'read_chat', 'harv_db', 'list_projects', 'project_status'],
  ...['report_note', 'rename_chat', 'generate_image', 'transcribe', 'list_scheduled'],
  ...['list_drives', 'terminal_read', 'browser_open', 'browser_snapshot', 'browser_scroll', 'browser_back', 'browser_tabs'],
  ...['browser_switch', 'browser_close', 'set_model', 'presence_demo'],
];
const DESKTOP_LOOKS = ['Snapshot', 'Screenshot', 'DisplayInventory', 'Wait', 'WaitFor'];

/** A desktop step of the view, or the end of its turn (scripts/claude-desktop.mjs → the gate's viewDesktop). */
export type ViewDesktop = (
  tabId: string,
  step: { tool: string; input: Record<string, unknown> } | null,
) => Promise<{ deny?: string; updated?: Record<string, unknown> }>;

export class ViewTools {
  private token = randomBytes(32).toString('hex');

  constructor(
    private server: (tabId: string, without: ReadonlySet<string>) => ReturnType<typeof harvServer>,
    private desktop: { server: () => McpStdioServerConfig | undefined; step: ViewDesktop },
  ) {}

  /** What the view is started with. */
  connection(tabId: string): { config: object; allow: string[]; desktop: boolean } {
    const desktop = this.desktop.server();
    const url = `http://127.0.0.1:${SERVER_PORT}/mcp/${encodeURIComponent(tabId)}`;
    return {
      config: {
        mcpServers: {
          harv: { type: 'http', url, headers: { Authorization: `Bearer ${this.token}` } },
          ...(desktop ? { [DESKTOP_SERVER]: desktop } : {}),
        },
      },
      allow: [...NO_QUESTION.map((t) => `mcp__harv__${t}`), ...(desktop ? DESKTOP_LOOKS.map((t) => `mcp__${DESKTOP_SERVER}__${t}`) : [])],
      desktop: !!desktop,
    };
  }

  private allowed(header: string | undefined): boolean {
    const given = Buffer.from(header ?? '');
    const want = Buffer.from(`Bearer ${this.token}`);
    return given.length === want.length && timingSafeEqual(given, want);
  }

  routes(app: FastifyInstance): void {
    app.post<{ Params: { tab: string } }>('/mcp/:tab', async (req, reply) => {
      if (!this.allowed(req.headers.authorization)) return reply.code(401).send({ error: 'Not allowed' });
      // Each request stands alone (no session to lose when Harv restarts).
      const { instance } = this.server(req.params.tab, NOT_IN_VIEW);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      reply.hijack();
      reply.raw.on('close', () => void instance.close());
      await instance.connect(transport);
      await transport.handleRequest(req.raw, reply.raw, req.body);
    });
    app.post<{ Params: { tab: string } }>('/mcp/:tab/desktop', async (req, reply) => {
      if (!this.allowed(req.headers.authorization)) return reply.code(401).send({ error: 'Not allowed' });
      const { tool, input } = (req.body ?? {}) as { tool?: unknown; input?: unknown };
      if (typeof tool !== 'string') return this.desktop.step(req.params.tab, null);
      return this.desktop.step(req.params.tab, {
        tool,
        input: input && typeof input === 'object' ? (input as Record<string, unknown>) : {},
      });
    });
    // No server-sent stream of its own, and no session to end.
    app.get('/mcp/:tab', async (_req, reply) => reply.code(405).send({ error: 'POST only' }));
    app.delete('/mcp/:tab', async (_req, reply) => reply.code(405).send({ error: 'POST only' }));
  }
}
