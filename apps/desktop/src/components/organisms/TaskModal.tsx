import { TemplateContext, TemplatePicker } from './TemplatePicker.tsx';
import { useContext, useEffect, useState } from 'react';
import { SCHEDULE_PROMPT_LIMIT } from '@agents-office-app/domain';
import type {
  CreateReservationInput,
  CreateTaskInput,
  OfficeSnapshot,
} from '@agents-office-app/domain';
import { useDialogForm } from '../../application/hooks/useDialogForm.ts';
import { useNow } from '../../application/hooks/useNow.ts';
import { appendAttachments, promptLengthWithAttachments } from '../../domain/task/attachments.ts';
import {
  applyTemplateToTaskForm,
  buildReservationInput,
  buildTaskInput,
  createTaskForm,
  isRelayComplete,
  reservationProblem,
  retargetTaskForm,
} from '../../domain/task/task-form.ts';
import type { TaskForm } from '../../domain/task/task-form.ts';
import { RelayStepsField } from '../molecules/RelayStepsField.tsx';
import { TaskReservationField } from '../molecules/TaskReservationField.tsx';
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
  onReserve,
  onVisitDesk,
  onClose,
  initialForm,
  initialAttachments = [],
}: {
  snapshot: OfficeSnapshot;
  agentId: string;
  canBrowse: boolean;
  onPickDirectory: (current: string) => Promise<string | null>;
  onVisitDesk?: (id: string) => void;
  onSubmit: (input: CreateTaskInput) => Promise<void>;
  onReserve: (input: CreateReservationInput) => Promise<void>;
  onClose: () => void;
  /** For tests; starts as a fresh form in the app. */
  initialForm?: Partial<TaskForm>;
  /** For tests; starts empty in the app. */
  initialAttachments?: readonly string[];
}) => {
  const templateContext = useContext(TemplateContext);
  const [templateVersion, setTemplateVersion] = useState(0);
  const find = (id: string) => snapshot.agents.find((agent) => agent.id === id);
  // Captured once: snapshot refreshes must never overwrite what is being typed.
  const [form, setForm] = useState(() => ({ ...createTaskForm(find(agentId)), ...initialForm }));
  const { busy, error, submit, browse } = useDialogForm(onPickDirectory);
  const [speaking, setSpeaking] = useState(false);
  const [attachments, setAttachments] = useState<readonly string[]>(initialAttachments);
  const project = snapshot.projects?.find(({ id }) => id === form.projectId);
  const agent = find(form.agentId);
  const targetId = agent?.id;
  const reserving = form.runAt !== null;
  const problem = reservationProblem(form, new Date(useNow(reserving, 15_000)), attachments);
  const relayReady = isRelayComplete(form.relay);
  const saveWorkflow = templateContext
    ? async (name: string) => {
        await templateContext.api.saveTemplate({
          name,
          prompt: form.prompt,
          agentId: agent?.id ?? null,
          relay: form.relay,
        });
        setTemplateVersion((current) => current + 1);
      }
    : undefined;
  useEffect(() => {
    if (targetId) onVisitDesk?.(targetId);
  }, [targetId, onVisitDesk]);

  return (
    <ModalDialog
      title="仕事を依頼"
      submitLabel={busy ? '送信中…' : reserving ? '予約する' : '依頼する'}
      canSubmit={
        !busy &&
        !speaking &&
        Boolean(form.prompt.trim()) &&
        Boolean(agent) &&
        relayReady &&
        !problem
      }
      error={error}
      onSubmit={() =>
        void submit(() => {
          const request = { ...form, prompt: appendAttachments(form.prompt, attachments) };
          return reserving
            ? onReserve(buildReservationInput(request))
            : onSubmit(buildTaskInput(request, snapshot.projects));
        })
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
            refreshKey={templateVersion}
            onInsert={(text, id, relay) =>
              setForm((current) =>
                applyTemplateToTaskForm(current, snapshot.agents, text, id, relay),
              )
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
        promptLimit={reserving ? SCHEDULE_PROMPT_LIMIT : undefined}
        promptLength={reserving ? promptLengthWithAttachments(form.prompt, attachments) : undefined}
        hasAttachments={attachments.length > 0}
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
        canSaveWorkflow={Boolean(form.prompt.trim()) && relayReady}
        onSaveWorkflow={saveWorkflow}
      />
      <TaskReservationField
        runAt={form.runAt}
        problem={problem}
        onChange={(runAt) => setForm((current) => ({ ...current, runAt }))}
      />
    </ModalDialog>
  );
};
