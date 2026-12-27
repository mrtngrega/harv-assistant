import { useChatSelect } from '../lib/chatStore.ts';
import { markOf, strongest, useUnseen, type Mark } from '../lib/marks.ts';
import { useSafety } from '../lib/safetyStore.ts';

/** A chat's state as one small sign (lib/marks.ts). */
export function ChatMark({ mark }: { mark: Mark }) {
  if (mark === 'asks')
    return (
      <span role="img" aria-label="Needs your answer" title="Needs your answer" className="flex-none font-semibold text-warn">
        !
      </span>
    );
  if (mark === 'busy')
    return <span role="img" aria-label="Harv is working" title="Harv is working" className="work-ring size-2.5 flex-none rounded-full" />;
  return (
    <span
      role="img"
      aria-label="Finished"
      title="Finished while you were elsewhere"
      className="flex-none text-[11px] font-semibold text-ok"
    >
      ✓
    </span>
  );
}

/** The mark of the open chats this row stands for (one chat, or a project's). */
export function useMark(of: { chatId?: string; projectId?: string }): Mark | null {
  const { approvals } = useSafety();
  const unseen = useUnseen();
  return useChatSelect((s) =>
    strongest(
      s.tabs
        .filter((t) => (of.chatId ? t.id === of.chatId : t.projectId === of.projectId))
        .map((t) =>
          markOf(
            t,
            approvals.some((a) => a.tabId === t.id),
            unseen,
          ),
        ),
    ),
  );
}
