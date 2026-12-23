// PreToolUse hook for Bash in this repo (.claude/settings.json): a `git commit` waits until ESLint
// passes on the files it may take (changed since HEAD, plus new ones). The rule "commit only on a real
// green" was in memory and still broken (2026-12-13: a new apps/web/serve.mjs went in with 9 lint
// errors because lint ran before the file existed), so it became this check (learn-from-session §2).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

let text = '';
for await (const chunk of process.stdin) text += chunk;
let command = '';
try {
  command = JSON.parse(text).tool_input?.command ?? '';
} catch {
  process.exit(0);
}
if (!/\bgit\s+(-C\s+\S+\s+)?commit\b/.test(command)) process.exit(0);

const repo = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const git = (...args) => {
  try {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
};
const files = [...new Set([...git('diff', '--name-only', 'HEAD'), ...git('ls-files', '--others', '--exclude-standard')])].filter(
  (f) => /\.(ts|tsx|js|mjs|cjs)$/.test(f) && existsSync(join(repo, f)),
);
if (!files.length) process.exit(0);

const eslint = join(repo, 'node_modules', 'eslint', 'bin', 'eslint.js');
if (!existsSync(eslint)) process.exit(0);
const run = spawnSync(process.execPath, [eslint, '--no-warn-ignored', '--max-warnings', '0', ...files], {
  cwd: repo,
  encoding: 'utf8',
  timeout: 110_000,
});
if (run.status === 0) process.exit(0);
const said = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim().split('\n').slice(0, 30).join('\n');
process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `Not committed: ESLint fails on files this commit would take. Fix them first (then run the commit again).\n${said || `eslint exited ${run.status}`}`,
    },
  }),
);
