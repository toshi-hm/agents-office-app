import { SCHEDULE_PROMPT_LIMIT, deriveTaskTitle } from '@agents-office-app/domain';
import type {
  Agent,
  CreateReservationInput,
  CreateTaskInput,
  Project,
  ProviderKind,
  ReasoningEffort,
  RelayStep,
  Task,
} from '@agents-office-app/domain';
import { getModelForProvider } from '../agent/provider-models.ts';
import { taskWorktreeTarget } from '../project/worktree-format.ts';
import { promptLengthWithAttachments, restoreTaskAttachments } from './attachments.ts';

// Shared with the server, which titles relay steps the same way (#157).
export { TITLE_LIMIT, deriveTaskTitle } from '@agents-office-app/domain';

export type TaskForm = Readonly<{
  title: string;
  /** Attachments removed from a past request because their original location is unknown. */
  omittedAttachments?: readonly string[];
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

/** A new request keeps the saved settings, never the old worktree's temporary folder. */
export const taskFormFromTask = (task: Task): TaskForm => ({
  title: task.title === deriveTaskTitle(task.prompt) ? '' : task.title,
  ...restoreTaskAttachments(task),
  agentId: task.agentId,
  provider: task.provider,
  model: task.model,
  effort: task.effort,
  workspacePath: task.worktreeTargets?.length || taskWorktreeTarget(task) ? '' : task.workspacePath,
  projectId: task.projectId ?? '',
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
  if (promptLengthWithAttachments(form.prompt, attachments) > SCHEDULE_PROMPT_LIMIT) {
    return `依頼内容は${SCHEDULE_PROMPT_LIMIT}文字までです`;
  }
  const time = new Date(form.runAt);
  if (Number.isNaN(time.getTime())) return '送信日時を入力してください';
  if (time <= now) return '送信日時には、これから先の日時を入力してください';
  return null;
};

/** The same request, kept by the server until `runAt`. */
export const buildReservationInput = (
  form: TaskForm,
  projects: readonly Project[] = [],
): CreateReservationInput => ({
  ...buildTaskInput(form, projects),
  runAt: new Date(form.runAt ?? '').toISOString(),
});
/**
 * Every lined-up request needs someone and something to do before the form may be sent. Someone
 * deleted while the form was being written no longer counts.
 */
export const isRelayComplete = (
  relay: readonly RelayStep[],
  agents: readonly Pick<Agent, 'id'>[],
): boolean =>
  relay.every(({ agentId, prompt }) => agents.some(({ id }) => id === agentId) && prompt.trim());

/** The prompt and relay a quick form keeps; a template insert appends text and replaces a non-empty relay. */
export const applyTemplateToQuickTask = (
  current: Readonly<{ prompt: string; relay: readonly RelayStep[] }>,
  text: string,
  relay: readonly RelayStep[] = [],
  agents?: readonly Agent[],
): Readonly<{ prompt: string; relay: readonly RelayStep[] }> => {
  const nextRelay = agents
    ? relay.filter((step) => agents.some((agent) => agent.id === step.agentId))
    : relay;
  return {
    prompt: current.prompt ? current.prompt + '\n' + text : text,
    relay: nextRelay.length ? nextRelay : current.relay,
  };
};

/** Inserts a template's text, optional default assignee, and relay steps (dropping deleted agents). */
export const applyTemplateToTaskForm = (
  form: TaskForm,
  agents: readonly Agent[],
  text: string,
  agentId: string | null,
  relay: readonly RelayStep[] = [],
): TaskForm => {
  const find = (id: string) => agents.find((agent) => agent.id === id);
  const target = agentId ? find(agentId) : undefined;
  const base = target && target.id !== form.agentId ? retargetTaskForm(form, target) : form;
  const nextRelay = relay.filter((step) => Boolean(find(step.agentId)));
  return {
    ...base,
    prompt: base.prompt ? base.prompt + '\n' + text : text,
    ...(nextRelay.length ? { relay: nextRelay } : {}),
  };
};
