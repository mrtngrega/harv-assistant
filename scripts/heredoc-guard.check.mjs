// Cases for heredoc-guard.mjs (the repo's PreToolUse hook): `node scripts/heredoc-guard.check.mjs`.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const guard = fileURLToPath(new URL('./heredoc-guard.mjs', import.meta.url));
const cases = [
  ['pkill -f user-data-dir=/tmp/x', true],
  ["ssh nb 'pgrep -f kde-inhibit || start'", true],
  ['pgrep -fl "tsx watch"', true],
  ['pgrep -x kde-inhibit', false],
  ['pgrep -f "[k]de-inhibit"', false],
  ['npm test 2>&1 | tail -5 && git commit -m x', true],
  ['npm run typecheck | grep error; git status', false],
  ['npm test && git commit -m x', false],
  ['set -o pipefail; npm test | tail && git commit -m x', false],
  ['npm test || echo fail', false],
  ['git log --oneline | grep pkill', false],
  ["cat <<'EOF'\na\\b\nEOF", true],
  ['ls -f', false],
  ["sed -i 's/a\\.b/c/' x.ts", true],
  ["sed -e 's#x#\\\\/y#' a.mjs > b.mjs", true],
  ["sed -i 's/foo/bar/' x.ts", false],
  ["sed -n '1,20p' x.ts", false],
  ["grep -n 'a\\.b' x | sed -n 1p", false],
  ['git commit -m "Learned: hooks (pgrep/pkill -f, piped check)"', false],
  ['ps aux; pkill -f node', true],
  ['x=$(pgrep -f vite)', true],
  ['sudo pkill -f harv', true],
  ["node -e \"const fs=require('fs');fs.writeFileSync('a.ts', s.replace('x', 'y\\n'))\"", true],
  ["python -I -c \"open('a.txt','w').write('a\\nb')\"", true],
  ["node -e \"const fs=require('fs');fs.writeFileSync('a.ts', s.replace('x', 'y'))\"", false],
  ['node -e "console.log(\'a\\nb\')"', false],
  ['node scripts/x.mjs "C:\\\\a"', false],
];
let bad = 0;
for (const [command, deny] of cases) {
  const out = execFileSync('node', [guard], { input: JSON.stringify({ tool_input: { command } }), encoding: 'utf8' });
  const got = out.includes('"deny"');
  if (got !== deny) bad++;
  console.log(got === deny ? 'ok  ' : 'FAIL', deny ? 'deny' : 'run ', JSON.stringify(command));
}
process.exit(bad);
