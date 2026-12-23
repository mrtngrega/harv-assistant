import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// Both files load in every chat, and they grew by a dated story per lesson until they were a third bigger than the
// rules in them (the audit of 2026-12-22). Over the limit: fold the new rule into one that covers the area.
const words = (file: string) =>
  readFileSync(new URL(`../../../../harv/${file}`, import.meta.url), 'utf8')
    .split(/\s+/)
    .filter(Boolean).length;

it.each([
  ['persona.md', 2700],
  ['dev-rules.md', 2000],
])('%s stays short', (file, most) => {
  expect(words(file)).toBeLessThan(most);
});
