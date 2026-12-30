import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import type { Agent } from '@agents-office-app/domain';
import type { ConversationEntry } from '../../domain/conversation/build-conversation.ts';
import { ConversationEntryItem, avatarAgentOf } from '../molecules/ConversationEntryItem.tsx';

const BOTTOM_SLACK_PX = 32;

const dayOf = (iso: string | null): string => {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' });
};

/**
 * One request as a chat, like a messaging app: the user on the right, agents on the left with
 * their face and name. While the agent works it follows new output until the reader scrolls up.
 */
export const Conversation = ({
  entries,
  agents,
  avatarUrls,
  live,
  children,
  onOpenTask,
  onSelectAgent,
}: {
  entries: readonly ConversationEntry[];
  agents: ReadonlyMap<string, Agent>;
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  live: boolean;
  children?: React.ReactNode;
  onOpenTask: (taskId: string) => void;
  onSelectAgent: (agentId: string) => void;
}) => {
  const container = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const last = entries.at(-1);
  const lastSize =
    last?.kind === 'message'
      ? last.text.length
      : last?.kind === 'typing'
        ? last.workLogs.length
        : 0;

  useLayoutEffect(() => {
    const element = container.current;
    if (element && following) element.scrollTop = element.scrollHeight;
  }, [following, entries.length, last?.key, lastSize]);

  // The log changes size when its tab opens or the window resizes; stay on the latest message.
  useEffect(() => {
    const element = container.current;
    if (!element || !following || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [following]);

  let previousDay = '';

  return (
    <div className="chat">
      <div
        ref={container}
        className="chat__scroll"
        role="log"
        aria-label="会話履歴"
        tabIndex={0}
        // What the reader opens stays where it was clicked instead of being scrolled past (#253).
        onClickCapture={(event) => {
          if ((event.target as Element).closest('summary, .change-card')) setFollowing(false);
        }}
        onScroll={(event) => {
          const element = event.currentTarget;
          setFollowing(
            element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK_PX,
          );
        }}
      >
        <div>
          <ol className="chat__list">
            {entries.map((entry) => {
              const at = 'at' in entry ? entry.at : null;
              const day = dayOf(at);
              const separator = day && day !== previousDay ? day : null;
              if (day) previousDay = day;
              return (
                <ConversationEntryItem
                  key={entry.key}
                  entry={entry}
                  daySeparator={separator}
                  agents={agents}
                  avatarUrl={(() => {
                    const id = avatarAgentOf(entry);
                    return id ? avatarUrls?.[id] : undefined;
                  })()}
                  onOpenTask={onOpenTask}
                  onSelectAgent={onSelectAgent}
                />
              );
            })}
          </ol>
          {children}
        </div>
      </div>
      {live && !following && (
        <button type="button" className="chat__latest" onClick={() => setFollowing(true)}>
          <ArrowDown size={12} aria-hidden="true" />
          最新へ
        </button>
      )}
    </div>
  );
};
