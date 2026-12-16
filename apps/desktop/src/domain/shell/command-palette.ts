import type { Agent, Task } from '@agents-office-app/domain';
import { normalizeForSearch, parseTaskQuery } from '../task/task-search.ts';
import { SHORTCUT_DEFINITIONS } from './shortcuts.ts';
import type { ShortcutCommand } from './shortcuts.ts';

export type PaletteItem =
  | Readonly<{ kind: 'command'; id: ShortcutCommand; label: string; detail: string }>
  | Readonly<{ kind: 'agent' | 'task'; id: string; label: string; detail: string }>;

/** Every command, agent and task the palette can call up, commands first. */
export const buildPaletteItems = (
  agents: readonly Agent[],
  tasks: readonly Task[],
): readonly PaletteItem[] => {
  const names = new Map(agents.map((agent) => [agent.id, agent.displayName]));
  return [
    ...SHORTCUT_DEFINITIONS.filter(({ command }) => command !== 'open-palette').map(
      ({ command, label, group }): PaletteItem => ({
        kind: 'command',
        id: command,
        label,
        detail: group,
      }),
    ),
    ...agents.map((agent): PaletteItem => ({
      kind: 'agent',
      id: agent.id,
      label: agent.displayName,
      detail: agent.teamName ?? '社長',
    })),
    ...tasks.map((task): PaletteItem => ({
      kind: 'task',
      id: task.id,
      label: task.title,
      detail: names.get(task.agentId) ?? '',
    })),
  ];
};

/** Keeps the items whose label or detail contains every word, normalized like the task search. */
export const filterPaletteItems = (
  items: readonly PaletteItem[],
  query: string,
): readonly PaletteItem[] => {
  const words = parseTaskQuery(query);
  if (words.length === 0) return items;
  return items.filter((item) => {
    const text = normalizeForSearch(`${item.label}\n${item.detail}`);
    return words.every((word) => text.includes(word));
  });
};
