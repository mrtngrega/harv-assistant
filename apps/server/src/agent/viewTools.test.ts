import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { NOT_IN_VIEW, ViewTools } from './viewTools.ts';

const post = (headers: Record<string, string>, method: string, params: object = {}) => ({
  method: 'POST' as const,
  url: '/mcp/chat-1',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  payload: { jsonrpc: '2.0', id: 1, method, params },
});

describe("Harv's tools in the Claude Code view", () => {
  const asked: string[] = [];
  const steps: unknown[] = [];
  let desktop: { command: string } | undefined = { command: 'windows-mcp' };
  const step = async (tabId: string, s: unknown) => (steps.push([tabId, s]), s ? { deny: 'another monitor' } : {});
  const view = new ViewTools(
    (tabId, without) => {
      asked.push(tabId);
      const all = ['plan_usage', 'browser_click', 'allow'].map((name) =>
        tool(name, name, {}, async () => ({ content: [{ type: 'text' as const, text: `${name} in ${tabId}` }] })),
      );
      return createSdkMcpServer({ name: 'harv', version: '1.0.0', tools: all.filter((t) => !without.has(t.name)) });
    },
    { server: () => desktop, step },
  );
  const app = Fastify();
  view.routes(app);
  const { config, allow } = view.connection('chat-1') as {
    config: { mcpServers: { harv: { headers: { Authorization: string } } } };
    allow: string[];
  };
  const auth = { authorization: config.mcpServers.harv.headers.Authorization };

  it('answers only with the token', async () => {
    expect((await app.inject(post({}, 'tools/list'))).statusCode).toBe(401);
    expect((await app.inject(post({ authorization: 'Bearer x' }, 'tools/list'))).statusCode).toBe(401);
    expect(asked).toEqual([]);
  });

  it('lists the safe tools and runs one for its own chat', async () => {
    const list = await app.inject(post(auth, 'tools/list'));
    expect(list.body).toContain('plan_usage');
    expect(list.body).toContain('browser_click');
    expect(list.body).not.toContain('"allow"');
    const run = await app.inject(post(auth, 'tools/call', { name: 'plan_usage', arguments: {} }));
    expect(run.body).toContain('plan_usage in chat-1');
  });

  it("has everything but what means nothing there, and leaves acting to Claude Code's own question", () => {
    for (const name of ['allow', 'disallow', 'claude_code', 'claude_code_read', 'run_command']) expect(NOT_IN_VIEW.has(name)).toBe(true);
    for (const name of ['format_drive', 'terminal_run', 'browser_open', 'hand_off', 'open_project'])
      expect(NOT_IN_VIEW.has(name)).toBe(false);
    expect(allow).toEqual(expect.arrayContaining(['mcp__harv__plan_usage', 'mcp__harv__browser_open', 'mcp__desktop__Snapshot']));
    for (const name of ['phone_notify', 'format_drive', 'terminal_run', 'browser_click', 'browser_upload', 'hand_off', 'forget'])
      expect(allow).not.toContain(`mcp__harv__${name}`);
    expect(allow).not.toContain('mcp__desktop__Click');
  });

  it('brings desktop control only when the user has it on, and asks Harv about each step', async () => {
    expect(view.connection('x')).toMatchObject({ desktop: true, config: { mcpServers: { desktop: { command: 'windows-mcp' } } } });
    const hook = (headers: Record<string, string>, payload: object) =>
      app.inject({ method: 'POST', url: '/mcp/chat-1/desktop', headers, payload });
    expect((await hook({}, { tool: 'mcp__desktop__Click' })).statusCode).toBe(401);
    expect(steps).toEqual([]);
    expect((await hook(auth, { tool: 'mcp__desktop__Click', input: { loc: [1, 2] } })).json()).toEqual({ deny: 'another monitor' });
    await hook(auth, { done: true });
    expect(steps).toEqual([
      ['chat-1', { tool: 'mcp__desktop__Click', input: { loc: [1, 2] } }],
      ['chat-1', null],
    ]);
    desktop = undefined;
    expect(view.connection('x').desktop).toBe(false);
    expect(JSON.stringify(view.connection('x'))).not.toContain('mcp__desktop__');
  });
});
