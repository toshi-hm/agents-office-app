import { SCHEDULE_PROMPT_LIMIT } from '@agents-office-app/domain';
import type {
  Agent,
  CreateReservationInput,
  CreateTaskInput,
  Project,
  ProviderKind,
  ReasoningEffort,
  RelayStep,
} from '@agents-office-app/domain';
import { getModelForProvider } from '../agent/provider-models.ts';
import { promptLengthWithAttachments } from './attachments.ts';

export const TITLE_LIMIT = 40;

export const deriveTaskTitle = (prompt: string): string => {
  const firstLine =
    prompt
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? '';
  const characters = [...firstLine];
  return characters.length > TITLE_LIMIT
    ? `${characters.slice(0, TITLE_LIMIT - 1).join('')}…`
    : firstLine;
};

export type TaskForm = Readonly<{
  title: string;
  prompt: string;
  agentId: string;
  provider: ProviderKind;
  model: string;
  effort: ReasoningEffort;
  workspacePath: string;
  /** Empty for none. */
  projectId: string;
  /** Local `YYYY-MM-DDTHH:MM` to send it at, as the date field gives it; null sends it now. */
  runAt: string | null;
  /** Requests to make, in order, once this one has succeeded. */
  relay: readonly RelayStep[];
}>;

export const createTaskForm = (agent: Agent | undefined): TaskForm => ({
  title: '',
  prompt: '',
  agentId: agent?.id ?? '',
  provider: agent?.provider ?? 'demo',
  model: agent?.model ?? '',
  effort: agent?.effort ?? 'medium',
  workspacePath: agent?.workspacePath ?? '',
  projectId: '',
  runAt: null,
  relay: [],
});

/** Switching the target agent keeps the text but adopts that agent's settings. */
export const retargetTaskForm = (form: TaskForm, agent: Agent | undefined): TaskForm => ({
  ...createTaskForm(agent),
  title: form.title,
  prompt: form.prompt,
  projectId: form.projectId,
  runAt: form.runAt,
  relay: form.relay,
});

/** Changing provider selects that provider's default model, or restores the agent's own. */
export const changeTaskProvider = (
  form: TaskForm,
  provider: ProviderKind,
  agent: Agent | undefined,
): TaskForm => ({
  ...form,
  provider,
  model: getModelForProvider(provider, agent),
});

/**
 * The model is always sent: an empty one means the CLI default, while omitting it would restore
 * the agent's model. An empty workspace path is omitted so the agent's folder applies. A project
 * with folders brings its own, so the workspace path is left to the server then.
 */
export const buildTaskInput = (
  form: TaskForm,
  projects: readonly Project[] = [],
): CreateTaskInput => {
  const prompt = form.prompt.trim();
  const model = form.model.trim();
  const project = projects.find(({ id }) => id === form.projectId);
  const workspacePath = project?.directories.length ? '' : form.workspacePath.trim();
  return {
    title: form.title.trim() || deriveTaskTitle(prompt),
    prompt,
    agentId: form.agentId,
    kind: 'task',
    provider: form.provider,
    model,
    effort: form.effort,
    ...(workspacePath ? { workspacePath } : {}),
    ...(project ? { projectId: project.id } : {}),
    ...(form.relay.length
      ? { relay: form.relay.map(({ agentId, prompt }) => ({ agentId, prompt: prompt.trim() })) }
      : {}),
  };
};

/** Why the reservation cannot be made yet, or null when it can. */
export const reservationProblem = (
  form: TaskForm,
  now: Date,
  attachments: readonly string[] = [],
): string | null => {
  if (form.runAt === null) return null;
  if (form.projectId) return '予約した依頼ではプロジェクトを選べません';
  if (promptLengthWithAttachments(form.prompt, attachments) > SCHEDULE_PROMPT_LIMIT) {
    return `依頼内容は${SCHEDULE_PROMPT_LIMIT}文字までです`;
  }
  const time = new Date(form.runAt);
  if (Number.isNaN(time.getTime())) return '送信日時を入力してください';
  if (time <= now) return '送信日時には、これから先の日時を入力してください';
  return null;
};

/** The same request, kept by the server until `runAt`. Projects are not supported here. */
export const buildReservationInput = (form: TaskForm): CreateReservationInput => ({
  // Without the project list no projectId is added.
  ...buildTaskInput(form),
  runAt: new Date(form.runAt ?? '').toISOString(),
});
/** Every lined-up request needs someone and something to do before the form may be sent. */
export const isRelayComplete = (relay: readonly RelayStep[]): boolean =>
  relay.every(({ agentId, prompt }) => agentId && prompt.trim());
