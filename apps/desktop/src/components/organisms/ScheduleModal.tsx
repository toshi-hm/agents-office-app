import { useRef, useState } from 'react';
import { SCHEDULE_PROMPT_LIMIT } from '@agents-office-app/domain';
import type {
  Agent,
  CreateScheduleInput,
  Project,
  TaskSchedule,
  Team,
  UpdateScheduleInput,
} from '@agents-office-app/domain';
import { useDialogForm } from '../../application/hooks/useDialogForm.ts';
import { useNow } from '../../application/hooks/useNow.ts';
import { projectNameOf } from '../../domain/project/project-format.ts';
import {
  buildScheduleInput,
  createScheduleForm,
  toggleWeekday,
  validateScheduleForm,
} from '../../domain/schedule/schedule-form.ts';
import type { ScheduleForm } from '../../domain/schedule/schedule-form.ts';
import { WEEKDAY_NAMES, WEEKDAY_ORDER } from '../../domain/schedule/schedule-format.ts';
import { replaceSpeech } from '../../domain/task/append-speech.ts';
import { FieldGroup } from '../atoms/FieldGroup.tsx';
import { PromptLengthHint } from '../atoms/PromptLengthHint.tsx';
import { TextAreaField } from '../atoms/TextAreaField.tsx';
import { TextField } from '../atoms/TextField.tsx';
import { ProjectSelectField } from '../molecules/ProjectSelectField.tsx';
import { ScheduleListItem } from '../molecules/ScheduleListItem.tsx';
import { TaskAssigneeField } from '../molecules/TaskAssigneeField.tsx';
import { ModalDialog } from './ModalDialog.tsx';
import { renderVoice } from './VoiceButton.tsx';

export type ScheduleHandlers = Readonly<{
  onCreate: (input: CreateScheduleInput) => Promise<void>;
  onUpdate: (id: string, input: UpdateScheduleInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onRunNow: (id: string) => Promise<void>;
}>;

/** Lists the office's recurring requests and adds or edits one. */
export const ScheduleModal = ({
  schedules,
  agents,
  teams,
  projects,
  defaultAgentId,
  onClose,
  now: fixedNow,
  ...handlers
}: ScheduleHandlers & {
  schedules: readonly TaskSchedule[];
  agents: readonly Agent[];
  teams: readonly Team[];
  projects: readonly Project[];
  defaultAgentId: string;
  onClose: () => void;
  /** For tests; the dialog otherwise follows the clock. */
  now?: Date;
}) => {
  const clock = useNow(fixedNow === undefined, 30_000);
  const now = fixedNow ?? new Date(clock);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Requests finish later; they must look at what is being edited then, not when they began.
  const editing = useRef(editingId);
  editing.current = editingId;
  const [form, setForm] = useState<ScheduleForm>(() => createScheduleForm(defaultAgentId));
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const { error, submit } = useDialogForm(async () => null);
  const [saving, setSaving] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const names = new Map(agents.map((agent) => [agent.id, agent.displayName]));
  const agentIds = new Set(names.keys());
  const problem = validateScheduleForm(form, agentIds, new Set(projects.map(({ id }) => id)));
  const project = projects.find(({ id }) => id === form.projectId);
  const update = (patch: Partial<ScheduleForm>) => setForm((current) => ({ ...current, ...patch }));

  /** A new schedule being written, kept while an existing one is edited. */
  const newDraft = useRef<ScheduleForm | null>(null);
  const startEditing = (schedule: TaskSchedule) => {
    if (editingId === schedule.id) return stopEditing();
    if (editingId === null) newDraft.current = form;
    setEditingId(schedule.id);
    setForm(createScheduleForm(defaultAgentId, schedule, agentIds));
  };
  const stopEditing = () => {
    setEditingId(null);
    setForm(newDraft.current ?? createScheduleForm(defaultAgentId));
    newDraft.current = null;
  };

  /** Row actions share the dialog's error line; the form stays as typed. Each row waits for its own. */
  const onRow = (id: string, action: () => Promise<void>) => {
    if (pending.has(id)) return;
    setPending((current) => new Set(current).add(id));
    void submit(action).finally(() =>
      setPending((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      }),
    );
  };

  const save = () => {
    setSaving(true);
    void submit(async () => {
      const input = buildScheduleInput(form);
      if (editingId) await handlers.onUpdate(editingId, input);
      else await handlers.onCreate(input);
      stopEditing();
    }).finally(() => setSaving(false));
  };

  return (
    <ModalDialog
      title="定期依頼"
      submitLabel={saving ? '保存中…' : editingId ? '変更を保存' : '追加する'}
      canSubmit={!saving && !speaking && problem === null}
      busy={saving || pending.size > 0}
      error={error}
      onSubmit={save}
      onClose={onClose}
    >
      <p className="field-hint">
        決まった曜日と時刻に、社員へ同じ依頼を送ります。アプリが起動している間だけ動きます。 Mac
        のスリープなどで15分以上遅れた回は飛ばし、下の一覧と通知でお知らせします。
      </p>
      {schedules.length === 0 ? (
        <p className="empty">まだ定期依頼はありません</p>
      ) : (
        <ul className="schedule-list" aria-label="登録済みの定期依頼">
          {schedules.map((schedule) => (
            <ScheduleListItem
              key={schedule.id}
              schedule={schedule}
              agentName={names.get(schedule.agentId) ?? null}
              projectName={projectNameOf(projects, schedule.projectId)}
              now={now}
              editing={editingId === schedule.id}
              // While the form is saving, nothing may switch or remove what it is saving.
              busy={saving || pending.has(schedule.id)}
              onToggle={(enabled) =>
                onRow(schedule.id, () => handlers.onUpdate(schedule.id, { enabled }))
              }
              onRunNow={() => onRow(schedule.id, () => handlers.onRunNow(schedule.id))}
              onEdit={() => startEditing(schedule)}
              onDelete={() =>
                onRow(schedule.id, async () => {
                  await handlers.onDelete(schedule.id);
                  if (editing.current === schedule.id) stopEditing();
                })
              }
            />
          ))}
        </ul>
      )}
      <fieldset className="schedule-form" disabled={saving}>
        <legend>{editingId ? '定期依頼を編集' : '新しい定期依頼'}</legend>
        {/* Keyed so that speech meant for one schedule never lands in another. */}
        <div className="voice-field" key={editingId}>
          <TextAreaField
            label="依頼内容"
            data-autofocus
            rows={4}
            value={form.prompt}
            aria-invalid={form.prompt.length > SCHEDULE_PROMPT_LIMIT || undefined}
            placeholder="例: 未読メールを確認し、返信が必要なものを一覧にしてください"
            onChange={(prompt) => update({ prompt })}
          />
          {renderVoice(
            (text, previous) =>
              setForm((current) => ({
                ...current,
                prompt: replaceSpeech(current.prompt, previous, text),
              })),
            setSpeaking,
          )}
        </div>
        <PromptLengthHint length={form.prompt.length} limit={SCHEDULE_PROMPT_LIMIT} />
        <TextField
          label="題名(省略すると依頼内容の1行目)"
          value={form.title}
          maxLength={200}
          onChange={(title) => update({ title })}
        />
        <div className="field-grid field-grid--two">
          <TaskAssigneeField
            teams={teams}
            agents={agents}
            placeholder="選び直してください"
            value={form.agentId}
            onChange={(agentId) => update({ agentId })}
          />
          <FieldGroup label="時刻">
            <input
              type="time"
              required
              value={form.time}
              onChange={(event) => update({ time: event.currentTarget.value })}
            />
          </FieldGroup>
        </div>
        <ProjectSelectField
          projects={projects}
          value={form.projectId}
          onChange={(projectId) => update({ projectId })}
        />
        {project?.useWorktree && project.directories.some(({ git }) => git) && (
          <p className="field-hint">
            送るたびに新しい worktree を作ります。マージ済みのものは「プロジェクト」の worktree
            管理からまとめて削除できます。
          </p>
        )}
        <div className="weekday-picker" role="group" aria-label="曜日">
          {WEEKDAY_ORDER.map((day) => (
            <button
              key={day}
              type="button"
              aria-pressed={form.weekdays.includes(day)}
              onClick={() => update({ weekdays: toggleWeekday(form.weekdays, day) })}
            >
              {WEEKDAY_NAMES[day]}
            </button>
          ))}
        </div>
        {problem && form.prompt.trim() && <p className="field-hint">{problem}</p>}
        {editingId && (
          <div className="button-row">
            <button type="button" className="button button--quiet" onClick={stopEditing}>
              編集をやめる
            </button>
          </div>
        )}
      </fieldset>
    </ModalDialog>
  );
};
