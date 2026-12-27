// Desktop control in a chat's Claude Code view (docs/PLAN.md §6ah): Harv shows his pill with STOP, keeps to his
// monitor and lets go at the end, the same as in his own chats. A hook of that view only (agent/claudeCode.ts):
//   node scripts/claude-desktop.mjs <the view's .mcp.json>
// Harv not answering means no desktop control: nobody would see the pill or could press STOP.
import { readFileSync } from 'node:fs';

let text = '';
for await (const chunk of process.stdin) text += chunk;
const input = JSON.parse(text);
const before = input.hook_event_name === 'PreToolUse';
try {
  const { url, headers } = JSON.parse(readFileSync(process.argv[2], 'utf8')).mcpServers.harv;
  const res = await fetch(`${url}/desktop`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(before ? { tool: input.tool_name, input: input.tool_input ?? {} } : { done: true }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Harv answered ${res.status}`);
  const { deny, updated } = await res.json();
  if (before && (deny || updated))
    console.log(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          ...(deny ? { permissionDecision: 'deny', permissionDecisionReason: deny } : { updatedInput: updated }),
        },
      }),
    );
} catch (err) {
  if (before)
    console.log(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: `Desktop control needs Harv running (${err.message}). Go on without it, or try again in a minute.`,
        },
      }),
    );
}
