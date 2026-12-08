// PreToolUse hook for Bash in this repo (.claude/settings.json). Lessons that kept coming back although
// memory had them become refusals here: a heredoc with a backslash, pgrep/pkill -f, a piped check
// before a commit. Cases: `node scripts/heredoc-guard.check.mjs` (2026-12-01).
// The heredoc one: refuses a heredoc whose body has a backslash. Git Bash heredocs (even quoted <<'EOF') silently lose or mangle backslashes, so a regex,
// "\n" in a string or a Windows path changes on the way into the file. It happened 15+ times
// (2026-11-09 … 11-13) although CLAUDE.md and memory warned. The fix that always works: write the
// script with the Write tool (scratchpad), then run it.
let text = '';
for await (const chunk of process.stdin) text += chunk;
let command = '';
try {
  command = JSON.parse(text).tool_input?.command ?? '';
} catch {
  process.exit(0);
}
// Each heredoc: from the line after `<<WORD` / `<<'WORD'` / `<<-"WORD"` to the line that is WORD.
const opener = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g;
let bad = false;
for (const m of command.matchAll(opener)) {
  const start = command.indexOf('\n', m.index);
  if (start < 0) continue;
  const end = command.slice(start + 1).search(new RegExp(`^\\s*${m[2]}\\s*$`, 'm'));
  const body = end < 0 ? command.slice(start + 1) : command.slice(start + 1, start + 1 + end);
  if (body.includes('\\')) bad = true;
}
let reason = bad
  ? 'This heredoc has a backslash, and Git Bash heredocs mangle backslashes (regexes, \\n in strings, Windows paths). Write the script or text with the Write tool (into the scratchpad), then run it.'
  : '';

// `pgrep -f` / `pkill -f` match the shell running the search (its own command line holds the text):
// a keep-awake never started (2026-10-29), pkill killed its own call twice (11-23, 11-27).
// The bracket trick ('[k]de-inhibit') can't match itself, so it passes. Only where it runs as a
// command (line start, after ; & | $( or an opening quote, sudo), not a mention in a commit message.
const selfMatch = /(?:^|[;&|]|\$\(|['"]|\bsudo)\s*p(grep|kill)\s[^;&|\n]*?-[a-zA-Z]*f[a-zA-Z]*\b[^;&|\n]*/m.exec(command);
if (!reason && selfMatch && !/\[[^\]]+\]/.test(selfMatch[0])) {
  reason =
    'pgrep -f / pkill -f also match the shell running this command (its command line holds the pattern), so the check lies or the call kills itself. Use -x <name>, a saved pid, or the bracket trick (pgrep -f "[k]de-inhibit").';
}

// A piped check hides its exit code, so `npm test | tail && git commit` commits on red (2026-11-20).
if (
  !reason &&
  /(npm (run )?(test|typecheck|lint|build)|vitest|tsc)\b(?:(?!&&)[^;\n])*(?<!\|)\|(?!\|)/.test(command) &&
  /&&\s*git (commit|push)/.test(command) &&
  !/pipefail/.test(command)
) {
  reason =
    "A piped check (npm test | …) passes on the last command's exit code, so the commit would run even when the check fails. Run the checks, read the real exit code, then commit in a separate call (or add set -o pipefail).";
}

// sed that writes (-i or a redirect) with a backslash in the command: quoting in Git Bash eats or
// doubles the backslashes, so a regex or path lands wrong in the file (11-17 classify.ts, 12-01 a check script).
if (!reason && /\bsed\b/.test(command) && command.includes('\\') && /\bsed\b[^|;&\n]*(\s-i|>)/.test(command)) {
  reason =
    'sed that writes a file with backslashes in the command: Git Bash quoting changes them, so the file gets a different regex or path. Use the Edit tool (or a script written with Write).';
}

// node -e / python -c that writes a file, with a backslash in the command: the shell's quoting turns
// "\n" into a real line break or eats it, and the file gets broken code (2026-12-05: a join('\n\n')
// in manager.ts became a line break inside a string; CLAUDE.md had warned since November).
if (
  !reason &&
  command.includes('\\') &&
  /\b(node|tsx)\s+(-e|--eval)\b|\bpython3?\s+(-I\s+)?-c\b/.test(command) &&
  /writeFileSync|writeFile\(|\.write\(|open\([^)]*['"]w/.test(command)
) {
  reason =
    'An inline node -e / python -c script that writes a file has a backslash: shell quoting changes it on the way in, so the file gets different text. Use the Edit tool, or write the script with Write (scratchpad) and run it.';
}

if (reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    }),
  );
}
