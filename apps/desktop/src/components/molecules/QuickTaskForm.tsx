import { useCallback, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Send } from 'lucide-react';
import type { Agent, Project, RelayStep, Team } from '@agents-office-app/domain';
import {
  requestSubmitLabel,
  resolveProjectSelection,
} from '../../domain/project/project-format.ts';
import { isSubmitKey } from '../../domain/shell/shortcuts.ts';
import { replaceSpeech } from '../../domain/task/append-speech.ts';
import { appendAttachments } from '../../domain/task/attachments.ts';
import { applyTemplateToQuickTask, isRelayComplete } from '../../domain/task/task-form.ts';
import type { AttachmentSlot } from './attachment-slot.ts';
import { EMPTY_QUICK_DRAFT } from '../../domain/task/quick-draft.ts';
import type { QuickDraft } from '../../domain/task/quick-draft.ts';
import type { QuickDraftState } from './quick-draft.ts';
import { ProjectSelectField } from './ProjectSelectField.tsx';
import { RelayStepsField } from './RelayStepsField.tsx';
import type { VoiceSlot } from './voice-slot.ts';
import type { QuickRequest } from '../../domain/shell/ui-state.ts';

/** One text box that hands the agent a task with its default settings. */
export const QuickTaskForm = ({
  agent,
  projects = [],
  busy,
  onAssign,
  onOpenTaskModal,
  voice,
  templates,
  attachments,
  agents,
  teams,
  title = 'かんたん依頼',
  keptDraft,
}: {
  agent: Agent;
  projects?: readonly Project[];
  busy: boolean;
  onAssign: (
    agentId: string,
    prompt: string,
    projectId?: string,
    relay?: readonly RelayStep[],
  ) => Promise<boolean>;
  onOpenTaskModal: (agentId: string, quick: QuickRequest) => void;
  voice: VoiceSlot;
  templates?: (
    insert: (text: string, agentId: string | null, relay: readonly RelayStep[]) => void,
  ) => ReactNode;
  /** The attach button; none where the form takes no files. */
  attachments?: AttachmentSlot;
  /** With teams, relay steps inserted from a template are shown and sent; without them, no relay UI. */
  agents?: readonly Agent[];
  teams?: readonly Team[];
  title?: string;
  /** Where the draft lives when it must outlast this form; without it, the form holds it. */
  keptDraft?: QuickDraftState | undefined;
}) => {
  const ownDraft = useState<QuickDraft>(EMPTY_QUICK_DRAFT);
  const [draft, setDraft] = keptDraft ?? ownDraft;
  const { prompt, relay, projectId, attached } = draft;
  const setPrompt = (prompt: string) => setDraft((current) => ({ ...current, prompt }));
  const setRelay = (relay: readonly RelayStep[]) => setDraft((current) => ({ ...current, relay }));
  const [speaking, setSpeaking] = useState(false);
  const setProjectId = (projectId: string) => setDraft((current) => ({ ...current, projectId }));
  const setAttached = useCallback(
    (update: (current: readonly string[]) => readonly string[]) =>
      setDraft((current) => ({ ...current, attached: update(current.attached) })),
    [setDraft],
  );
  const [attaching, setAttaching] = useState(false);
  const { project, value: selectedProjectId } = resolveProjectSelection(projects, projectId);
  /**
   * Only what was sent: anything added meanwhile is for the next request.
   * The project stays: the next request usually belongs to the same one.
   */
  const dropSent = () =>
    setDraft((current) => ({
      ...current,
      ...(current.prompt === prompt && current.relay === relay ? { prompt: '', relay: [] } : {}),
      ...(current.attached === attached ? { attached: [] } : {}),
    }));
  const relayReady = relay.length === 0 || isRelayComplete(relay, agents ?? []);
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!prompt.trim() || busy || speaking || attaching || !relayReady) return;
    if (
      await onAssign(
        agent.id,
        appendAttachments(prompt, attached),
        project?.id,
        relay.length ? relay : undefined,
      )
    ) {
      dropSent();
    }
  };
  return (
    <form className="card quick-assign" onSubmit={(event) => void submit(event)}>
      <h3 className="section-title">{title}</h3>
      <textarea
        value={prompt}
        rows={3}
        // Success may move on to the request's conversation, which would drop a new draft.
        readOnly={busy}
        placeholder={`${agent.displayName}にお願いしたいこと…`}
        aria-label={`${agent.displayName}への依頼内容`}
        onChange={(event) => setPrompt(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (!isSubmitKey(event.nativeEvent)) return;
          event.preventDefault();
          void submit();
        }}
      />
      {templates?.((text, _agentId, insertedRelay) => {
        // The form stays bound to its agent, so a template's default assignee does not apply here;
        // its body and relay do.
        setDraft((current) => ({
          ...current,
          ...applyTemplateToQuickTask(current, text, insertedRelay, agents),
        }));
      })}
      {agents && teams && relay.length > 0 && (
        <RelayStepsField teams={teams} agents={agents} steps={relay} onChange={setRelay} />
      )}
      {attachments?.(
        attached,
        setAttached,
        project?.directories.length
          ? project.directories.map(({ path }) => path)
          : [agent.workspacePath],
        setAttaching,
      )}
      <ProjectSelectField projects={projects} value={selectedProjectId} onChange={setProjectId} />
      <div className="button-row button-row--between">
        <button
          type="button"
          className="link"
          disabled={busy || speaking || attaching}
          onClick={() =>
            onOpenTaskModal(agent.id, {
              prompt,
              relay,
              projectId: project?.id ?? '',
              attached,
              onSent: dropSent,
            })
          }
        >
          詳しく指定する
        </button>
        <div className="button-row">
          {voice(
            (text, previous) =>
              setDraft((current) => ({
                ...current,
                prompt: replaceSpeech(current.prompt, previous, text),
              })),
            setSpeaking,
          )}
          <button
            type="submit"
            className="button button--primary"
            disabled={!prompt.trim() || busy || speaking || attaching || !relayReady}
            aria-busy={busy || undefined}
          >
            <Send size={13} aria-hidden="true" />
            {requestSubmitLabel(project, busy)}
            <kbd>⌘↵</kbd>
          </button>
        </div>
      </div>
    </form>
  );
};
