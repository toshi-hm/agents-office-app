import type { Agent, RelayStep, Task } from '@agents-office-app/domain';

/** What is written in a quick request form or a reply box before it is sent. */
export type QuickDraft = Readonly<{
  prompt: string;
  relay: readonly RelayStep[];
  projectId: string;
  attached: readonly string[];
}>;

export const EMPTY_QUICK_DRAFT: QuickDraft = {
  prompt: '',
  relay: [],
  projectId: '',
  attached: [],
};

/** Names a form: the president's in the overview, one per agent, and one reply box per request. */
export type DraftKey = 'president' | `quick:${string}` | `reply:${string}`;

/** Whether a restart would lose this draft. The chosen project alone is nothing written. */
export const isDraftUnsent = ({ prompt, relay, attached }: QuickDraft): boolean =>
  prompt.trim() !== '' || relay.length > 0 || attached.length > 0;

/** Whether its form can still be opened; a draft to a deleted agent must not hold up anything. */
export const isDraftReachable = (
  key: DraftKey,
  { agents, tasks }: Readonly<{ agents: readonly Agent[]; tasks: readonly Task[] }>,
): boolean => {
  if (key === 'president') return true;
  const id = key.slice(key.indexOf(':') + 1);
  const agentId = key.startsWith('quick:')
    ? id
    : tasks.find((task) => task.id === id && !task.archivedAt)?.agentId;
  return agents.some((agent) => agent.id === agentId);
};
