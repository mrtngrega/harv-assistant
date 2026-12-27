import { useState } from 'react';
import { chat } from '../../lib/chatStore.ts';
import type { HeldStep } from '../../lib/turns.ts';
import { STRIP_ACTION } from '../strip.ts';

const PICK = 'h-7 cursor-pointer rounded-md border px-3 text-xs leading-none';

/**
 * The steps Harv holds for the user's yes, docked on the command line, each with its own Yes and No (the user's
 * pick of three drafts, 2026-12-25: `docs/review/held-steps-mockup.html`, C). One step answers at once; several
 * go together once each has its answer. A reply in their own words still works.
 */
export function HeldDock({ tabId, steps }: { tabId: string; steps: HeldStep[] }) {
  const [picks, setPicks] = useState<Record<number, boolean>>({});
  const [open, setOpen] = useState<number | null>(null);
  const answer = (yes: (n: number) => boolean) => chat.answerHeld(tabId, steps, new Set(steps.filter((s) => yes(s.n)).map((s) => s.n)));
  const pick = (n: number, yes: boolean) => {
    const next = { ...picks, [n]: yes };
    if (steps.every((s) => s.n in next)) return answer((x) => next[x]!);
    setPicks(next);
  };
  const left = steps.filter((s) => !(s.n in picks)).length;
  return (
    <section
      aria-label="Steps waiting for your yes"
      data-held-dock
      className="mx-3 mb-1 flex max-h-[45%] flex-none animate-fade-in flex-col overflow-y-auto rounded-xl border border-warn/30 bg-[rgb(16_24_34/0.75)] text-[13px]"
    >
      {steps.length > 1 && (
        <div className="flex items-center gap-1 border-b border-line py-0.5 pr-2 pl-3 text-xs">
          <span className="mr-auto text-warn">{left < steps.length ? `${left} more to answer` : `${steps.length} steps wait for you`}</span>
          <button
            type="button"
            onClick={() => answer(() => true)}
            className={`${STRIP_ACTION} text-muted hover:bg-white/10 hover:text-ink`}
          >
            yes to all
          </button>
          <button
            type="button"
            onClick={() => answer(() => false)}
            className={`${STRIP_ACTION} text-muted hover:bg-white/10 hover:text-ink`}
          >
            no to all
          </button>
        </div>
      )}
      {steps.map((s) => (
        <div key={s.n} data-held-step={s.n} className="border-b border-line px-3 py-2 last:border-b-0">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="break-words text-ink">{s.title}</div>
              <div className="text-xs text-muted">
                {s.why}
                {s.command && (
                  <button
                    type="button"
                    aria-expanded={open === s.n}
                    onClick={() => setOpen(open === s.n ? null : s.n)}
                    className="ml-2 cursor-pointer underline underline-offset-2 hover:text-ink"
                  >
                    {open === s.n ? 'hide command' : 'show command'}
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-none gap-1.5">
              <button
                type="button"
                aria-label={`Yes: ${s.title}`}
                aria-pressed={picks[s.n] === true}
                onClick={() => pick(s.n, true)}
                className={`${PICK} ${picks[s.n] === true ? 'border-warn bg-warn text-[#0f1620]' : 'border-warn/55 text-warn hover:bg-warn/15'}`}
              >
                Yes
              </button>
              <button
                type="button"
                aria-label={`No: ${s.title}`}
                aria-pressed={picks[s.n] === false}
                onClick={() => pick(s.n, false)}
                className={`${PICK} ${picks[s.n] === false ? 'border-ink/60 bg-white/15 text-ink' : 'border-line text-muted hover:bg-white/10 hover:text-ink'}`}
              >
                No
              </button>
            </div>
          </div>
          {open === s.n && (
            <pre className="mt-1.5 mb-0 max-h-40 overflow-auto rounded bg-black/30 px-2 py-1 text-xs whitespace-pre-wrap text-ink">
              {s.command}
            </pre>
          )}
        </div>
      ))}
    </section>
  );
}
