// SessionStart hook of a chat's Claude Code view (apps/server/src/agent/claudeCode.ts): notes which session is on
// screen. /clear and /resume switch to another one, and Harv reopened the old chat (the user, 2026-12-23).
// Prints nothing: a SessionStart hook's output would become part of the conversation.
import { writeFileSync } from 'node:fs';

let text = '';
for await (const chunk of process.stdin) text += chunk;
try {
  const { session_id: session } = JSON.parse(text);
  if (/^[\w-]{1,64}$/.test(session)) writeFileSync(process.argv[2], session);
} catch {
  // Not noted: Harv keeps the session it knows.
}
