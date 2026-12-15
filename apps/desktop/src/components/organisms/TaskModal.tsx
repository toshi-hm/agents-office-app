import { TemplatePicker } from './TemplatePicker.tsx';
import { useEffect, useState } from 'react';
import type {
  CreateReservationInput,
  CreateTaskInput,
  OfficeSnapshot,
} from '@agents-office-app/domain';
import { useDialogForm } from '../../application/hooks/useDialogForm.ts';
import { useNow } from '../../application/hooks/useNow.ts';
import {
  buildReservationInput,
  buildTaskInput,
  createTaskForm,
  reservationProblem,
  retargetTaskForm,
} from '../../domain/task/task-form.ts';
import { TaskReservationField } from '../molecules/TaskReservationField.tsx';
import { TaskAssigneeField } from '../molecules/TaskAssigneeField.tsx';
import { TaskFormFields } from '../molecules/TaskFormFields.tsx';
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
}: {
  snapshot: OfficeSnapshot;
  agentId: string;
  canBrowse: boolean;
  onPickDirectory: (current: string) => Promise<string | null>;
  onVisitDesk?: (id: string) => void;
  onSubmit: (input: CreateTaskInput) => Promise<void>;
  onReserve: (input: CreateReservationInput) => Promise<void>;
  onClose: () => void;
}) => {
  const find = (id: string) => snapshot.agents.find((agent) => agent.id === id);
  // Captured once: snapshot refreshes must never overwrite what is being typed.
  const [form, setForm] = useState(() => createTaskForm(find(agentId)));
  const { busy, error, submit, browse } = useDialogForm(onPickDirectory);
  const [speaking, setSpeaking] = useState(false);
  const agent = find(form.agentId);
  const targetId = agent?.id;
  const reserving = form.runAt !== null;
  const problem = reservationProblem(form, new Date(useNow(reserving, 15_000)));
  useEffect(() => {
    if (targetId) onVisitDesk?.(targetId);
  }, [targetId, onVisitDesk]);

  return (
    <ModalDialog
      title="仕事を依頼"
      submitLabel={busy ? '送信中…' : reserving ? '予約する' : '依頼する'}
      canSubmit={!busy && !speaking && Boolean(form.prompt.trim()) && Boolean(agent) && !problem}
      error={error}
      onSubmit={() =>
        void submit(() =>
          reserving
            ? onReserve(buildReservationInput(form))
            : onSubmit(buildTaskInput(form, snapshot.projects)),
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
        onUpdate={setForm}
        onBrowse={() =>
          browse(form.workspacePath, (workspacePath) =>
            setForm((current) => ({ ...current, workspacePath })),
          )
        }
      />
      <TaskReservationField
        runAt={form.runAt}
        problem={problem}
        onChange={(runAt) => setForm((current) => ({ ...current, runAt }))}
      />
    </ModalDialog>
  );
};
