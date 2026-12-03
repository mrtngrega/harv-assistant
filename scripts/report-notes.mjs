#!/usr/bin/env node
// SessionStart hook: puts the open notes of harv_report.md (the user's bug and idea list, gitignored)
// in front of the session, so "start" can't skip them. A note added after one session's start was
// missed for a whole session (2026-12-01: the Grep glob bug); remembering to read the file is a habit,
// so it became this hook (learn-from-session §2).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const file = join(root, 'harv_report.md');
const notes = existsSync(file)
  ? readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => /^\s*-\s+\S/.test(l))
  : [];
const line = notes.length
  ? `harv_report.md has ${notes.length} open note(s); report them at "start":\n${notes.map((n) => n.slice(0, 400)).join('\n')}`
  : 'harv_report.md has no open notes.';
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line } }));
