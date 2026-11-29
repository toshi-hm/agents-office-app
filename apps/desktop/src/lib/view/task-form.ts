import type {
  Agent,
  CreateTaskInput,
  ProviderKind,
  ReasoningEffort,
} from '@agents-office-app/domain';
import { getModelForProvider } from './models.ts';

export const TITLE_LIMIT = 40;

export function deriveTaskTitle(prompt: string): string {
  const firstLine =
    prompt
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? '';
  const characters = [...firstLine];
  return characters.length > TITLE_LIMIT
    ? `${characters.slice(0, TITLE_LIMIT - 1).join('')}…`
    : firstLine;
}

export type TaskForm = Readonly<{
  title: string;
  prompt: string;
  agentId: string;
  provider: ProviderKind;
  model: string;
  effort: ReasoningEffort;
  workspacePath: string;
}>;

export function createTaskForm(agent: Agent | undefined): TaskForm {
  return {
    title: '',
    prompt: '',
    agentId: agent?.id ?? '',
    provider: agent?.provider ?? 'demo',
    model: agent?.model ?? '',
    effort: agent?.effort ?? 'medium',
    workspacePath: agent?.workspacePath ?? '',
  };
}

/** Switching the target agent keeps the text but adopts that agent's settings. */
export function retargetTaskForm(form: TaskForm, agent: Agent | undefined): TaskForm {
  return { ...createTaskForm(agent), title: form.title, prompt: form.prompt };
}

/** Changing provider selects that provider's default model, or restores the agent's own. */
export function changeTaskProvider(
  form: TaskForm,
  provider: ProviderKind,
  agent: Agent | undefined,
): TaskForm {
  return { ...form, provider, model: getModelForProvider(provider, agent) };
}

/**
 * The model is always sent: an empty one means the CLI default, while omitting it would restore
 * the agent's model. An empty workspace path is omitted so the agent's folder applies.
 */
export function buildTaskInput(form: TaskForm): CreateTaskInput {
  const prompt = form.prompt.trim();
  const model = form.model.trim();
  const workspacePath = form.workspacePath.trim();
  return {
    title: form.title.trim() || deriveTaskTitle(prompt),
    prompt,
    agentId: form.agentId,
    kind: 'task',
    provider: form.provider,
    model,
    effort: form.effort,
    ...(workspacePath ? { workspacePath } : {}),
  };
}
