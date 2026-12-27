import { useEffect, useRef, useState } from 'react';
import { getSettings, updateSettings, useProjects, useSettings } from '../lib/useHarvSocket.ts';
import { HISTORY_QUERY_MAX, type HistoryItem, type Project } from '@harv/shared';
import { chat, useChatSelect, useHistory } from '../lib/chatStore.ts';
import { ChatMark, useMark } from './ChatMark.tsx';
import { Icon } from './tools/explorer/icons.tsx';

const DAY = 86_400_000;
/** The marker column at the start of every row (2026-11-10: titles started at three different edges). */
const MARK = 'flex w-3 flex-none items-center justify-center';
/** The Projects, Pinned and Chats headers: accent caps with a rule after them, so they stand out; the day groups stay plain (the user, 2026-12-05). */
const SECTION =
  'flex items-center gap-2 px-2 pt-2 pb-1 text-[10.5px] font-semibold tracking-[1.5px] text-accent uppercase after:order-1 after:h-px after:flex-1 after:bg-accent/25';

/** Today / Yesterday / This week / Older, by the chat's last activity. */
function groupByDay(items: HistoryItem[], now = new Date()): { label: string; items: HistoryItem[] }[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const buckets: { label: string; from: number; items: HistoryItem[] }[] = [
    { label: 'Today', from: startOfToday, items: [] },
    { label: 'Yesterday', from: startOfToday - DAY, items: [] },
    { label: 'This week', from: startOfToday - 6 * DAY, items: [] },
    { label: 'Older', from: -Infinity, items: [] },
  ];
  for (const item of items) buckets.find((b) => item.updatedAt >= b.from)!.items.push(item);
  return buckets.filter((b) => b.items.length > 0);
}

/** The row's buttons (pin, delete) lie over the title's end on hover. */
const ROW_BUTTON = `size-7 cursor-pointer rounded-md bg-[rgb(16_24_34/0.9)] text-muted hover:bg-white/10`;

function HistoryRow({ item, active, pinned = false }: { item: HistoryItem; active: boolean; pinned?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const mark = useMark({ chatId: item.id });

  if (confirming) {
    return (
      <div className="flex min-h-9 items-center gap-2 rounded-lg bg-black/25 px-2 text-xs">
        <span className="flex-1 truncate text-muted">Delete for good?</span>
        <button
          type="button"
          onClick={() => chat.deleteChat(item.id)}
          className="cursor-pointer rounded-md px-2 py-1 text-warn hover:bg-white/10"
        >
          yes
        </button>
        <button type="button" onClick={() => setConfirming(false)} className="cursor-pointer rounded-md px-2 py-1 hover:bg-white/10">
          no
        </button>
      </div>
    );
  }

  return (
    // The title gets the whole row; the buttons lie over its end on hover (pass B, B35).
    <div className={`group relative flex items-center rounded-lg transition-colors hover:bg-white/5 ${active ? 'bg-white/10' : ''}`}>
      <button
        type="button"
        onClick={() => chat.openFromHistory(item.id)}
        // The chat's one-line summary (docs/PLAN.md §6c) on hover, under its name.
        title={item.summary ? `${item.title}\n${item.summary}` : item.title}
        className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-2 py-1 text-left text-xs"
      >
        {/* One marker column for every row (open dot, project icon), so all titles start at one edge. */}
        <span className={MARK}>
          {/* A pinned chat's marker is a pin, bright while the chat is open. */}
          {mark ? (
            <ChatMark mark={mark} />
          ) : pinned ? (
            <span aria-label={item.open ? 'open' : undefined} className={item.open ? 'text-accent' : 'text-faint/60'}>
              <Icon name="pin" size={12} />
            </span>
          ) : (
            item.open && <span aria-label="open" className="size-1.5 rounded-full bg-accent/70" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{item.title}</span>
          {item.snippet && <span className="truncate text-[11px] text-faint">{item.snippet}</span>}
        </span>
      </button>
      <div className="absolute right-1 flex gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          onClick={() => togglePin(item.id)}
          aria-label={`${pinned ? 'Unpin' : 'Pin'} ${item.title}`}
          title={pinned ? 'Unpin' : 'Pin to the top'}
          className={`${ROW_BUTTON} ${pinned ? 'text-accent' : ''}`}
        >
          <Icon name="pin" size={14} className="mx-auto block" />
        </button>
        <button type="button" onClick={() => setConfirming(true)} aria-label={`Delete ${item.title}`} className={ROW_BUTTON}>
          <Icon name="close" size={12} className="mx-auto block" />
        </button>
      </div>
    </div>
  );
}

/** Pins a chat to the top of the history, or takes the pin off. */
function togglePin(id: string) {
  const pinned = getSettings().pinnedChats;
  updateSettings({ pinnedChats: pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id] });
}

/**
 * One row per project (the user's wish): its chats stay out of the dated history.
 * Clicking it goes to the project's open tab, else its latest chat, else a new chat in it.
 */
function ProjectRow({ project, latest, active }: { project: Project; latest?: HistoryItem; active: boolean }) {
  const tabId = useChatSelect((s) => s.tabs.find((t) => t.projectId === project.id)?.id);
  const mark = useMark({ projectId: project.id });
  const open = () => {
    if (tabId) chat.setActive(tabId);
    else if (latest) chat.openFromHistory(latest.id);
    else chat.setProject(chat.newTab(), project.id);
  };
  return (
    <button
      type="button"
      onClick={open}
      title={project.path}
      className={`flex min-h-9 w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-white/5 ${active ? 'bg-white/10' : ''}`}
    >
      <span aria-hidden="true" className={`${MARK} text-accent/80`}>
        <Icon name="project" size={12} />
      </span>
      <span className="min-w-0 flex-1 truncate">{project.name}</span>
      {mark && (
        <span className={MARK}>
          <ChatMark mark={mark} />
        </span>
      )}
    </button>
  );
}

export function HistorySidebar() {
  // Collapsed at first (the user's wish), then remembered per device (pass B, B21), like the stats panel.
  const { historyOpen, projectsFolded, pinnedChats } = useSettings();
  const open = historyOpen;
  const setOpen = (on: boolean) => updateSettings({ historyOpen: on });
  const { items, query } = useHistory();
  const activeId = useChatSelect((s) => s.activeId);
  const activeProject = useChatSelect((s) => s.tabs.find((t) => t.id === s.activeId)?.projectId);
  const { list: projects } = useProjects();
  const [draft, setDraft] = useState(query);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Search as you type, without a request per keystroke.
  useEffect(() => {
    clearTimeout(timer.current);
    if (draft !== query) timer.current = setTimeout(() => chat.searchHistory(draft), 250);
    return () => clearTimeout(timer.current);
  }, [draft, query]);

  if (!open) {
    return (
      <nav aria-label="Chat history (collapsed)" className="glass flex w-full flex-none rounded-2xl px-2 py-2.5 lg:w-12 lg:px-1.5">
        {/* One button with the word in it, like the stats panel's LIVE button (the user's wish). */}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Expand history"
          className="flex min-h-8 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2 text-[11px] tracking-[2px] text-muted hover:bg-white/5 lg:flex-col lg:justify-start lg:px-0 lg:py-2"
        >
          <span className="lg:order-2 lg:[writing-mode:vertical-rl]">HISTORY</span>
          <Icon name="right" size={14} className="text-ink" />
        </button>
      </nav>
    );
  }

  // Project chats live under their project's row, not in the dated list.
  const pinned = pinnedChats.map((id) => items.find((i) => i.id === id)).filter((i) => i !== undefined);
  const groups = groupByDay(items.filter((i) => !i.projectId && !pinned.includes(i)));
  const latest = new Map<string, HistoryItem>();
  for (const item of items) if (item.projectId && !latest.has(item.projectId)) latest.set(item.projectId, item);
  const q = query.trim().toLowerCase();
  const shownProjects = projects
    .filter((p) => !q || latest.has(p.id) || p.name.toLowerCase().includes(q))
    .sort((a, b) => (latest.get(b.id)?.updatedAt ?? 0) - (latest.get(a.id)?.updatedAt ?? 0) || a.name.localeCompare(b.name));
  // A search shows its projects even when the section is folded.
  const showProjects = !projectsFolded || !!q;

  return (
    <nav
      aria-label="Chat history"
      className={`glass flex w-full flex-col gap-2.5 rounded-2xl p-3 max-h-64 lg:max-h-[calc(var(--app-h)-110px)] lg:w-[230px] lg:flex-none 2xl:w-[300px]`}
    >
      <button
        type="button"
        onClick={() => setOpen(false)}
        aria-label="Collapse history"
        className="flex min-h-8 w-full cursor-pointer items-center justify-between rounded-lg px-2 text-[11px] tracking-[2px] text-muted hover:bg-white/5"
      >
        <span>HISTORY</span>
        <Icon name="left" size={14} className="text-ink" />
      </button>
      <label htmlFor="history-search" className="sr-only">
        Search chats
      </label>
      <input
        id="history-search"
        type="search"
        maxLength={HISTORY_QUERY_MAX}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="search chats…"
        className="min-h-9 rounded-[9px] border border-line bg-black/20 px-2.5 text-xs outline-none placeholder:text-faint focus:border-accent/60"
      />
      <div className="-mx-1 flex flex-col gap-2 overflow-y-auto px-1">
        {shownProjects.length > 0 && (
          <div className="flex flex-col gap-0.5">
            <button
              type="button"
              onClick={() => updateSettings({ projectsFolded: !projectsFolded })}
              aria-expanded={showProjects}
              className={`${SECTION} cursor-pointer rounded-lg hover:bg-white/5`}
            >
              <span>Projects{showProjects ? '' : ` (${shownProjects.length})`}</span>
              <Icon name="chevron" size={12} className={`order-2 ${showProjects ? '' : '-rotate-90'}`} />
            </button>
            {showProjects &&
              shownProjects.map((p) => <ProjectRow key={p.id} project={p} latest={latest.get(p.id)} active={p.id === activeProject} />)}
          </div>
        )}
        {pinned.length > 0 && (
          <div className="flex flex-col gap-0.5 pt-2">
            <div className={SECTION}>Pinned</div>
            {pinned.map((item) => (
              <HistoryRow key={item.id} item={item} active={item.id === activeId} pinned />
            ))}
          </div>
        )}
        {/* Set apart from the pinned chats, which looked like one list with these (the user, 2026-12-23). */}
        {groups.length > 0 && (pinned.length > 0 || shownProjects.length > 0) && (
          <div className="pt-2">
            <div className={SECTION}>Chats</div>
          </div>
        )}
        {groups.length === 0
          ? !shownProjects.length &&
            !pinned.length && (
              <p className="px-2 pt-4 text-xs leading-relaxed text-faint">
                {query ? 'No chats match.' : 'No chats yet. Saved chats will show up here.'}
              </p>
            )
          : groups.map((g) => (
              <div key={g.label} className="flex flex-col gap-0.5">
                <div className="px-2 pt-1 pb-0.5 text-[11px] text-muted">{g.label}</div>
                {g.items.map((item) => (
                  <HistoryRow key={item.id} item={item} active={item.id === activeId} />
                ))}
              </div>
            ))}
      </div>
    </nav>
  );
}
