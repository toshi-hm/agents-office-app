import { memo } from 'react';
import { CornerDownRight } from 'lucide-react';
import { TASK_STATUS_LABELS, formatAffiliation, type Agent } from '@agents-office-app/domain';
import type { ConversationEntry, Speaker } from '../../domain/conversation/build-conversation.ts';
import { Avatar } from '../atoms/Avatar.tsx';
import { CopyButton } from '../atoms/CopyButton.tsx';
import { Markdown } from '../atoms/Markdown.tsx';
import { LogContent } from './LogContent.tsx';

const timeOf = (iso: string | null): string => {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
};

const SpeakerHead = ({ agent }: { agent: Agent | undefined }) => (
  <span className="chat__speaker">
    <span className="chat__name">{agent?.displayName ?? '退職した社員'}</span>
    {agent && <span className="chat__role">{formatAffiliation(agent)}</span>}
  </span>
);

const WorkLogs = ({ logs }: { logs: (ConversationEntry & { kind: 'message' })['workLogs'] }) =>
  logs.length > 0 ? (
    <details className="chat__work">
      <summary>作業ログ {logs.length}件</summary>
      <div className="chat__work-body">
        <LogContent logs={logs} />
      </div>
    </details>
  ) : null;

/** The agent whose picture an entry shows, if any. */
export const avatarAgentOf = (entry: ConversationEntry): string | undefined => {
  if (entry.kind === 'message')
    return entry.speaker.kind === 'agent' ? entry.speaker.agentId : undefined;
  return entry.kind === 'typing' ? entry.agentId : undefined;
};

/**
 * Single timeline entry in a request's conversation feed. It takes only the one picture it shows
 * and is memoized, so a picture arriving for someone else does not redraw (and re-parse) it.
 */
export const ConversationEntryItem = memo(
  ({
    entry,
    daySeparator,
    agents,
    avatarUrl,
    onOpenTask,
    onSelectAgent,
  }: {
    entry: ConversationEntry;
    daySeparator: string | null;
    agents: ReadonlyMap<string, Agent>;
    avatarUrl?: string | undefined;
    onOpenTask: (taskId: string) => void;
    onSelectAgent: (agentId: string) => void;
  }) => {
    const agentOf = (speaker: Speaker) =>
      speaker.kind === 'agent' ? agents.get(speaker.agentId) : undefined;

    return (
      <li className="chat__item">
        {daySeparator && <p className="chat__day">{daySeparator}</p>}
        {entry.kind === 'message' &&
          (entry.speaker.kind === 'user' ? (
            <div className="chat__row chat__row--mine">
              <time className="chat__time">{timeOf(entry.at)}</time>
              {/* As typed: Markdown would join the lines and drop characters such as * (#281). */}
              <div className="chat__bubble chat__bubble--mine">{entry.text}</div>
            </div>
          ) : (
            <div className="chat__row">
              <button
                type="button"
                className="chat__face"
                aria-label={`${agentOf(entry.speaker)?.displayName ?? '社員'}を選ぶ`}
                onClick={() =>
                  entry.speaker.kind === 'agent' && onSelectAgent(entry.speaker.agentId)
                }
              >
                <Avatar
                  name={agentOf(entry.speaker)?.displayName}
                  color={agentOf(entry.speaker)?.avatarColor}
                  src={avatarUrl}
                  size="md"
                />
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
                <WorkLogs logs={entry.workLogs} />
              </div>
            </div>
          ))}
        {entry.kind === 'handoff' && (
          <button type="button" className="chat__handoff" onClick={() => onOpenTask(entry.task.id)}>
            <CornerDownRight size={13} aria-hidden="true" />
            {entry.relation === 'previous' ? (
              <span>
                前の仕事: <strong>{agents.get(entry.task.agentId)?.displayName ?? '社員'}</strong>{' '}
                の「{entry.task.title}」
              </span>
            ) : (
              <span>
                {entry.relation === 'next'
                  ? '次の仕事: '
                  : `${agents.get(entry.from)?.displayName ?? '社員'} が `}
                <strong>{agents.get(entry.task.agentId)?.displayName ?? '社員'}</strong> に依頼「
                {entry.task.title}」
              </span>
            )}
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
              <Avatar
                name={agents.get(entry.agentId)?.displayName}
                color={agents.get(entry.agentId)?.avatarColor}
                src={avatarUrl}
                size="md"
              />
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
  },
);
