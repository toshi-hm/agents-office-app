import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Check, Copy, CornerDownRight } from 'lucide-react';
import { TASK_STATUS_LABELS, formatAffiliation, type Agent } from '@agents-office-app/domain';
import type { ConversationEntry, Speaker } from '../../lib/view/conversation.ts';
import { Avatar } from '../atoms/Avatar.tsx';
import { Markdown } from '../atoms/Markdown.tsx';
import { LogContent } from './LogContent.tsx';

const BOTTOM_SLACK_PX = 32;

const timeOf = (iso: string | null): string => {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
};

const dayOf = (iso: string | null): string => {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' });
};

const CopyButton = ({ text }: { text: string }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="chat__copy"
      aria-label={copied ? 'コピーしました' : '発言をコピー'}
      title={copied ? 'コピーしました' : 'コピー'}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
    </button>
  );
};

const SpeakerHead = ({ agent }: { agent: Agent | undefined }) => (
  <span className="chat__speaker">
    <span className="chat__name">{agent?.displayName ?? '退職した社員'}</span>
    {agent && (
      <span className="chat__role">
        {formatAffiliation(agent)}
      </span>
    )}
  </span>
);

const WorkLogs = ({ logs }: { logs: ConversationEntry & { kind: 'message' } }) =>
  logs.workLogs.length > 0 ? (
    <details className="chat__work">
      <summary>作業ログ {logs.workLogs.length}件</summary>
      <div className="chat__work-body">
        <LogContent logs={logs.workLogs} />
      </div>
    </details>
  ) : null;

/**
 * One request as a chat, like a messaging app: the user on the right, agents on the left with
 * their face and name. While the agent works it follows new output until the reader scrolls up.
 */
export const Conversation = ({
  entries,
  agents,
  live,
  onOpenTask,
  onSelectAgent,
}: {
  entries: readonly ConversationEntry[];
  agents: ReadonlyMap<string, Agent>;
  live: boolean;
  onOpenTask: (taskId: string) => void;
  onSelectAgent: (agentId: string) => void;
}) => {
  const container = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const last = entries.at(-1);
  const lastSize = last?.kind === 'message' ? last.text.length : last?.kind === 'typing' ? last.workLogs.length : 0;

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
    return () => observer.disconnect();
  }, [following]);

  const agentOf = (speaker: Speaker) =>
    speaker.kind === 'agent' ? agents.get(speaker.agentId) : undefined;
  let previousDay = '';

  return (
    <div className="chat">
      <div
        ref={container}
        className="chat__scroll"
        role="log"
        aria-label="会話履歴"
        tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget;
          setFollowing(element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK_PX);
        }}
      >
        <ol className="chat__list">
          {entries.map((entry) => {
            const at = 'at' in entry ? entry.at : null;
            const day = dayOf(at);
            const separator = day && day !== previousDay ? day : null;
            if (day) previousDay = day;
            return (
              <li key={entry.key} className="chat__item">
                {separator && <p className="chat__day">{separator}</p>}
                {entry.kind === 'message' &&
                  (entry.speaker.kind === 'user' ? (
                    <div className="chat__row chat__row--mine">
                      <time className="chat__time">{timeOf(entry.at)}</time>
                      <div className="chat__bubble chat__bubble--mine">
                        <Markdown text={entry.text} />
                      </div>
                    </div>
                  ) : (
                    <div className="chat__row">
                      <button
                        type="button"
                        className="chat__face"
                        aria-label={`${agentOf(entry.speaker)?.displayName ?? '社員'}を選ぶ`}
                        onClick={() => entry.speaker.kind === 'agent' && onSelectAgent(entry.speaker.agentId)}
                      >
                        <Avatar agent={agentOf(entry.speaker)} size="md" />
                      </button>
                      <div className="chat__body">
                        <SpeakerHead agent={agentOf(entry.speaker)} />
                        <div className="chat__line">
                          <div className="chat__bubble">
                            <Markdown text={entry.text} />
                          </div>
                          <span className="chat__aside">
                            <CopyButton text={entry.text} />
                            <time className="chat__time">{timeOf(entry.at)}</time>
                          </span>
                        </div>
                        <WorkLogs logs={entry} />
                      </div>
                    </div>
                  ))}
                {entry.kind === 'handoff' && (
                  <button type="button" className="chat__handoff" onClick={() => onOpenTask(entry.task.id)}>
                    <CornerDownRight size={13} aria-hidden="true" />
                    <span>
                      {agents.get(entry.from)?.displayName ?? '社員'} が{' '}
                      <strong>{agents.get(entry.task.agentId)?.displayName ?? '社員'}</strong> に依頼「
                      {entry.task.title}」
                    </span>
                    <span className="chat__handoff-status">{TASK_STATUS_LABELS[entry.task.status]}</span>
                  </button>
                )}
                {entry.kind === 'notice' && (
                  <p className="chat__notice" data-tone={entry.tone}>
                    {entry.text}
                  </p>
                )}
                {entry.kind === 'typing' && (
                  <div className="chat__row">
                    <span className="chat__face">
                      <Avatar agent={agents.get(entry.agentId)} size="md" />
                    </span>
                    <div className="chat__body">
                      <SpeakerHead agent={agents.get(entry.agentId)} />
                      <div className="chat__bubble chat__bubble--typing" aria-label="作業中">
                        <span className="chat__dots" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                        {entry.workLogs.length > 0 && (
                          <span className="chat__progress">
                            {entry.workLogs.at(-1)?.text.trim().split('\n').at(-1)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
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
