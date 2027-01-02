import { TemplateContext, TemplatePicker } from './TemplatePicker.tsx';
import { useContext, useState } from 'react';
import { SCHEDULE_PROMPT_LIMIT } from '@agents-office-app/domain';
import type {
  CreateReservationInput,
  CreateTaskInput,
  OfficeSnapshot,
} from '@agents-office-app/domain';
import { getModelOptions } from '../../domain/agent/provider-models.ts';
import { useDialogForm } from '../../application/hooks/useDialogForm.ts';
import { useNow } from '../../application/hooks/useNow.ts';
import {
  appendAttachments,
  promptLengthWithAttachments,
  splitAttachments,
} from '../../domain/task/attachments.ts';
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
import type { QuickRequest } from '../../domain/shell/ui-state.ts';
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
  onClose,
  initialForm,
  quick,
  initialAttachments = quick?.attached ?? [],
}: {
  snapshot: OfficeSnapshot;
  agentId: string;
  canBrowse: boolean;
  onPickDirectory: (current: string) => Promise<string | null>;
  onSubmit: (input: CreateTaskInput) => Promise<void>;
  onReserve: (input: CreateReservationInput) => Promise<void>;
  onClose: () => void;
  /** Saved request settings; omitted for the usual fresh form. */
  initialForm?: Partial<TaskForm>;
  /** What was already written in a quick form. */
  quick?: Omit<QuickRequest, 'onSent'> | undefined;
  /** For tests; otherwise what the quick form had. */
  initialAttachments?: readonly string[];
}) => {
  const templateContext = useContext(TemplateContext);
  const [templateVersion, setTemplateVersion] = useState(0);
  const find = (id: string) => snapshot.agents.find((agent) => agent.id === id);
  // Captured once: snapshot refreshes must never overwrite what is being typed.
  const [initial] = useState(() => splitAttachments(initialForm?.prompt ?? ''));
  const [form, setForm] = useState(() => ({
    ...createTaskForm(find(agentId)),
    ...(quick ? { prompt: quick.prompt, relay: quick.relay, projectId: quick.projectId } : {}),
    ...initialForm,
    ...(initialForm ? { prompt: initial.prompt } : {}),
  }));
  const { busy, error, submit, browse } = useDialogForm(onPickDirectory);
  const [speaking, setSpeaking] = useState(false);
  const [attachments, setAttachments] = useState<readonly string[]>([
    ...initial.paths,
    ...initialAttachments,
  ]);
  const [attaching, setAttaching] = useState(false);
  const project = snapshot.projects?.find(({ id }) => id === form.projectId);
  const agent = find(form.agentId);
  const reserving = form.runAt !== null;
  const reservationError = reservationProblem(
    form,
    new Date(useNow(reserving, 15_000)),
    attachments,
  );
  const selectionProblem =
    !agent && (initialForm || form.agentId)
      ? '担当する社員を選び直してください'
      : form.projectId && !project
        ? 'プロジェクトが削除されています。選び直してください'
        : initialForm &&
            agent &&
            !getModelOptions(
              form.provider,
              agent.provider === form.provider ? agent.model : '',
            ).some(({ value }) => value === form.model)
          ? 'モデルが選択肢にありません。選び直してください'
          : null;
  const problem = selectionProblem ?? reservationError;
  const relayReady = isRelayComplete(form.relay, snapshot.agents);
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

  return (
    <ModalDialog
      title="仕事を依頼"
      submitLabel={busy ? '送信中…' : reserving ? '予約する' : '依頼する'}
      canSubmit={
        !busy &&
        !speaking &&
        !attaching &&
        Boolean(form.prompt.trim()) &&
        Boolean(agent) &&
        relayReady &&
        !problem
      }
      busy={busy}
      error={error ?? selectionProblem}
      onSubmit={() =>
        void submit(() => {
          const request = { ...form, prompt: appendAttachments(form.prompt, attachments) };
          return reserving
            ? onReserve(buildReservationInput(request, snapshot.projects))
            : onSubmit(buildTaskInput(request, snapshot.projects));
        })
      }
      onClose={onClose}
    >
      <TaskAssigneeField
        teams={snapshot.teams}
        agents={snapshot.agents}
        value={agent ? form.agentId : ''}
        placeholder="担当する社員を選んでください"
        onChange={(id) =>
          setForm((current) => ({
            ...retargetTaskForm(current, find(id)),
            ...(initialForm ? { workspacePath: current.workspacePath } : {}),
          }))
        }
      />
      {initialForm?.omittedAttachments?.length ? (
        <p className="notice" role="status">
          元の場所を確認できないため、次の添付を外しました。必要なファイルを添付し直してください。
          {'\n'}
          {initialForm.omittedAttachments.join('\n')}
        </p>
      ) : null}
      {initial.paths.some((path) => attachments.includes(path)) && (
        <p className="notice" role="status">
          引き継いだ添付の元のファイルが残っているか確認してください。削除されている場合は添付し直してください。
        </p>
      )}
      <TaskFormFields
        templates={
          <TemplatePicker
            refreshKey={templateVersion}
            onInsert={(text, id, relay) =>
              setForm((current) => ({
                ...applyTemplateToTaskForm(current, snapshot.agents, text, id, relay),
                ...(initialForm ? { workspacePath: current.workspacePath } : {}),
              }))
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
            onSaving={setAttaching}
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
        problem={reservationError}
        onChange={(runAt) => setForm((current) => ({ ...current, runAt }))}
      />
    </ModalDialog>
  );
};
