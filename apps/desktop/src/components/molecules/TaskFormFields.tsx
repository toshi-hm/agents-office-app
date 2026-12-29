import type { ReactNode } from 'react';
import type { Agent, Project } from '@agents-office-app/domain';
import { describeDirectory, resolveProjectSelection } from '../../domain/project/project-format.ts';
import { replaceSpeech } from '../../domain/task/append-speech.ts';
import { TITLE_LIMIT, changeTaskProvider, deriveTaskTitle } from '../../domain/task/task-form.ts';
import type { TaskForm } from '../../domain/task/task-form.ts';
import { PromptLengthHint } from '../atoms/PromptLengthHint.tsx';
import { TextAreaField } from '../atoms/TextAreaField.tsx';
import { TextField } from '../atoms/TextField.tsx';
import { WorkspaceField } from '../atoms/WorkspaceField.tsx';
import { ProjectSelectField } from './ProjectSelectField.tsx';
import { ProviderModelFields } from './ProviderModelFields.tsx';
import type { VoiceSlot } from './voice-slot.ts';

/** What to do and how to run it. Updates are functional so no keystroke is lost. */
export const TaskFormFields = ({
  form,
  agent,
  projects,
  canBrowse,
  onUpdate,
  onBrowse,
  templates,
  voice,
  attachments,
  promptLimit,
  promptLength,
  hasAttachments = false,
}: {
  form: TaskForm;
  agent: Agent | undefined;
  projects: readonly Project[];
  canBrowse: boolean;
  onUpdate: (update: (current: TaskForm) => TaskForm) => void;
  onBrowse: () => void;
  templates?: ReactNode;
  voice: VoiceSlot;
  /** Shown under the request text. */
  attachments?: ReactNode;
  /** Shown when a length limit applies (for reservations). */
  promptLimit?: number;
  /** Length including attached paths when `promptLimit` is set. */
  promptLength?: number;
  hasAttachments?: boolean;
}) => {
  const patch = (next: Partial<TaskForm>) => onUpdate((current) => ({ ...current, ...next }));
  const { project, value: projectId } = resolveProjectSelection(projects, form.projectId);
  const effectiveLength = promptLength ?? form.prompt.length;
  const overLimit = promptLimit !== undefined && effectiveLength > promptLimit;
  return (
    <>
      <div className="voice-field">
        <TextAreaField
          label="依頼内容"
          data-autofocus
          rows={5}
          value={form.prompt}
          aria-invalid={overLimit || undefined}
          placeholder="例: READMEを読んで、改善点を3つ提案してください。"
          onChange={(prompt) => patch({ prompt })}
        />
        {voice((text, previous) =>
          onUpdate((current) => ({
            ...current,
            prompt: replaceSpeech(current.prompt, previous, text),
          })),
        )}
      </div>
      {templates}
      {attachments}
      {promptLimit !== undefined && (
        <PromptLengthHint
          length={effectiveLength}
          limit={promptLimit}
          hasAttachments={hasAttachments}
        />
      )}
      <TextField
        label="件名（省略可）"
        value={form.title}
        maxLength={TITLE_LIMIT * 3}
        placeholder={deriveTaskTitle(form.prompt) || '依頼内容の1行目を使います'}
        onChange={(title) => patch({ title })}
      />
      <ProviderModelFields
        provider={form.provider}
        model={form.model}
        effort={form.effort}
        agent={agent}
        onProvider={(provider) =>
          onUpdate((current) => changeTaskProvider(current, provider, agent))
        }
        onModel={(model) => patch({ model })}
        onEffort={(effort) => patch({ effort })}
      />
      <ProjectSelectField
        projects={projects}
        value={projectId}
        onChange={(projectId) => patch({ projectId })}
      />
      {project?.directories.length ? (
        <div className="field-hint">
          次のフォルダで作業します（中は確認なしで変更）:
          {project.directories.map((directory) => (
            <div key={directory.path}>{describeDirectory(directory, project.useWorktree)}</div>
          ))}
        </div>
      ) : (
        <WorkspaceField
          value={form.workspacePath}
          placeholder="空欄で社員の作業フォルダ"
          canBrowse={canBrowse}
          onChange={(workspacePath) => patch({ workspacePath })}
          onBrowse={onBrowse}
        />
      )}
    </>
  );
};
