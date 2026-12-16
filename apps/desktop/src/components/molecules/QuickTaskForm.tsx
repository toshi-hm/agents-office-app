import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Send } from 'lucide-react';
import type { Agent, Project } from '@agents-office-app/domain';
import {
  requestSubmitLabel,
  resolveProjectSelection,
} from '../../domain/project/project-format.ts';
import { isSubmitKey } from '../../domain/shell/shortcuts.ts';
import { replaceSpeech } from '../../domain/task/append-speech.ts';
import { appendAttachments } from '../../domain/task/attachments.ts';
import type { AttachmentSlot } from './attachment-slot.ts';
import { ProjectSelectField } from './ProjectSelectField.tsx';
import type { VoiceSlot } from './voice-slot.ts';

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
  title = 'かんたん依頼',
}: {
  agent: Agent;
  projects?: readonly Project[];
  busy: boolean;
  onAssign: (agentId: string, prompt: string, projectId?: string) => Promise<boolean>;
  onOpenTaskModal: (agentId: string) => void;
  voice: VoiceSlot;
  templates?: (insert: (text: string) => void) => ReactNode;
  /** The attach button; none where the form takes no files. */
  attachments?: AttachmentSlot;
  title?: string;
}) => {
  const [prompt, setPrompt] = useState('');
  const [speaking, setSpeaking] = useState(false);
  // Kept after sending: the next request usually belongs to the same project.
  const [projectId, setProjectId] = useState('');
  const [attached, setAttached] = useState<readonly string[]>([]);
  const { project, value: selectedProjectId } = resolveProjectSelection(projects, projectId);
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!prompt.trim() || busy || speaking) return;
    if (await onAssign(agent.id, appendAttachments(prompt, attached), project?.id)) {
      setPrompt('');
      setAttached([]);
    }
  };
  return (
    <form className="card quick-assign" onSubmit={(event) => void submit(event)}>
      <h3 className="section-title">{title}</h3>
      <textarea
        value={prompt}
        rows={3}
        placeholder={`${agent.displayName}にお願いしたいこと…`}
        aria-label={`${agent.displayName}への依頼内容`}
        onChange={(event) => setPrompt(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (!isSubmitKey(event.nativeEvent)) return;
          event.preventDefault();
          void submit();
        }}
      />
      {templates?.((text) => setPrompt((current) => (current ? current + '\n' + text : text)))}
      {attachments?.(
        attached,
        setAttached,
        project?.directories.length
          ? project.directories.map(({ path }) => path)
          : [agent.workspacePath],
      )}
      <ProjectSelectField projects={projects} value={selectedProjectId} onChange={setProjectId} />
      <div className="button-row button-row--between">
        <button type="button" className="link" onClick={() => onOpenTaskModal(agent.id)}>
          詳しく指定する
        </button>
        <div className="button-row">
          {voice(
            (text, previous) => setPrompt((current) => replaceSpeech(current, previous, text)),
            setSpeaking,
          )}
          <button
            type="submit"
            className="button button--primary"
            disabled={!prompt.trim() || busy || speaking}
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
