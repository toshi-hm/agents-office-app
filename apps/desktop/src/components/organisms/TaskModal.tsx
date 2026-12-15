import { TemplatePicker } from './TemplatePicker.tsx';
import { useEffect, useState } from 'react';
import type { CreateTaskInput, OfficeSnapshot } from '@agents-office-app/domain';
import { useDialogForm } from '../../application/hooks/useDialogForm.ts';
import { appendAttachments } from '../../domain/task/attachments.ts';
import {
  buildTaskInput,
  createTaskForm,
  isRelayComplete,
  retargetTaskForm,
} from '../../domain/task/task-form.ts';
import { RelayStepsField } from '../molecules/RelayStepsField.tsx';
import { TaskAssigneeField } from '../molecules/TaskAssigneeField.tsx';
import { TaskFormFields } from '../molecules/TaskFormFields.tsx';
import { AttachmentBar } from './AttachmentBar.tsx';
import { ModalDialog } from './ModalDialog.tsx';
import { renderVoice } from './VoiceButton.tsx';

export const TaskModal = ({
  snapshot,
  agentId,
  canBrowse,
  onPickDirectory,
  onSubmit,
  onVisitDesk,
  onClose,
}: {
  snapshot: OfficeSnapshot;
  agentId: string;
  canBrowse: boolean;
  onPickDirectory: (current: string) => Promise<string | null>;
  onVisitDesk?: (id: string) => void;
  onSubmit: (input: CreateTaskInput) => Promise<void>;
  onClose: () => void;
}) => {
  const find = (id: string) => snapshot.agents.find((agent) => agent.id === id);
  // Captured once: snapshot refreshes must never overwrite what is being typed.
  const [form, setForm] = useState(() => createTaskForm(find(agentId)));
  const { busy, error, submit, browse } = useDialogForm(onPickDirectory);
  const [speaking, setSpeaking] = useState(false);
  const [attachments, setAttachments] = useState<readonly string[]>([]);
  const project = snapshot.projects?.find(({ id }) => id === form.projectId);
  const agent = find(form.agentId);
  const targetId = agent?.id;
  useEffect(() => {
    if (targetId) onVisitDesk?.(targetId);
  }, [targetId, onVisitDesk]);

  return (
    <ModalDialog
      title="仕事を依頼"
      submitLabel={busy ? '送信中…' : '依頼する'}
      canSubmit={
        !busy &&
        !speaking &&
        Boolean(form.prompt.trim()) &&
        Boolean(agent) &&
        isRelayComplete(form.relay)
      }
      error={error}
      onSubmit={() =>
        void submit(() =>
          onSubmit(
            buildTaskInput(
              { ...form, prompt: appendAttachments(form.prompt, attachments) },
              snapshot.projects,
            ),
          ),
        )
      }
      onClose={onClose}
    >
      <TaskAssigneeField
        teams={snapshot.teams}
        agents={snapshot.agents}
        value={form.agentId}
        onChange={(id) => setForm((current) => retargetTaskForm(current, find(id)))}
      />
      <TaskFormFields
        templates={
          <TemplatePicker
            onInsert={(text, id) =>
              setForm((current) => {
                const target = id ? find(id) : undefined;
                return {
                  ...(target && target.id !== current.agentId
                    ? retargetTaskForm(current, target)
                    : current),
                  prompt: current.prompt ? current.prompt + '\n' + text : text,
                };
              })
            }
          />
        }
        form={form}
        agent={agent}
        projects={snapshot.projects ?? []}
        canBrowse={canBrowse}
        voice={(onText) => renderVoice(onText, setSpeaking)}
        attachments={
          <AttachmentBar
            paths={attachments}
            onChange={setAttachments}
            folders={
              project?.directories.length
                ? project.directories.map(({ path }) => path)
                : [form.workspacePath || agent?.workspacePath || '']
            }
          />
        }
        onUpdate={setForm}
        onBrowse={() =>
          browse(form.workspacePath, (workspacePath) =>
            setForm((current) => ({ ...current, workspacePath })),
          )
        }
      />
      <RelayStepsField
        teams={snapshot.teams}
        agents={snapshot.agents}
        steps={form.relay}
        onChange={(relay) => setForm((current) => ({ ...current, relay }))}
      />
    </ModalDialog>
  );
};
