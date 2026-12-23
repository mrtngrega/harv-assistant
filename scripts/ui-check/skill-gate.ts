// A skill that pre-approves its own shell command (allowed-tools) runs it while it loads, with no PreToolUse:
// does the SDK still show it to PreSkillShellCommand, and does a deny stop it? No model reply is needed for the
// typed skill; at most one short Haiku turn. Usage: npx tsx scripts/ui-check/skill-gate.ts
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { buildOptions } from '../../apps/server/src/agent/options.ts';

async function run(deny: boolean): Promise<{ hook: string[]; pre: number; ran: boolean }> {
  const cwd = mkdtempSync(join(tmpdir(), 'harv-skill-gate-'));
  const dir = join(cwd, '.claude', 'skills', 'probe');
  mkdirSync(dir, { recursive: true });
  const skill = [
    '---',
    'name: probe',
    'description: probe test',
    'allowed-tools: Bash(touch *)',
    '---',
    'Out: !`touch ran.txt`',
    'Say done.',
  ];
  writeFileSync(join(dir, 'SKILL.md'), skill.join('\n'));
  const hook: string[] = [];
  let pre = 0;
  const q = query({
    prompt: '/probe',
    options: {
      ...buildOptions('haiku', 'low', new AbortController()),
      cwd,
      settingSources: ['project'],
      tools: { type: 'preset', preset: 'claude_code' },
      maxTurns: 1,
      persistSession: false,
      hooks: {
        PreToolUse: [{ hooks: [async () => ((pre += 1), {})] }],
        PreSkillShellCommand: [
          {
            hooks: [
              async (i) => {
                if (i.hook_event_name !== 'PreSkillShellCommand') return {};
                hook.push(`${i.command_name}: ${i.tool_input.command}`);
                return {
                  hookSpecificOutput: { hookEventName: 'PreSkillShellCommand' as const, permissionDecision: deny ? 'deny' : 'allow' },
                };
              },
            ],
          },
        ],
      },
    },
  });
  for await (const m of q) if (m.type === 'result') break;
  const ran = existsSync(join(cwd, 'ran.txt'));
  rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
  return { hook, pre, ran };
}

const [open, shut] = await Promise.all([run(false), run(true)]);
const check = (name: string, ok: boolean, extra: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${JSON.stringify(extra)})`);
  if (!ok) process.exitCode = 1;
};
check('the hook sees the command, PreToolUse does not', open.hook.length === 1 && open.pre === 0, open);
check('allowed: it ran', open.ran, open.ran);
check('denied: it did not run', shut.hook.length === 1 && !shut.ran, shut);
