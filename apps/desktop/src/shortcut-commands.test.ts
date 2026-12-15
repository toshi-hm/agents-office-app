import { describe, expect, test } from 'bun:test';
import type { WindowMode } from '@agents-office-app/domain';
import { stepAgentId } from './domain/agent/group-agents.ts';
import { runCommand } from './domain/shell/commands.ts';
import type { CommandContext } from './domain/shell/commands.ts';
import { snapshot } from './test-fixtures.ts';

const setup = (patch: Partial<CommandContext> = {}) => {
  const calls: string[] = [];
  const note = (name: string) => () => calls.push(name);
  const context: CommandContext = {
    mode: 'full',
    modalOpen: false,
    ready: true,
    closeModal: note('closeModal'),
    clearSelection: note('clearSelection'),
    refresh: note('refresh'),
    changeMode: (next: WindowMode, after: () => void) => {
      calls.push(`mode:${next}`);
      after();
    },
    openTaskModal: note('openTaskModal'),
    askPresident: note('askPresident'),
    openAgentModal: note('openAgentModal'),
    openSettingsModal: note('openSettingsModal'),
    openSchedulesModal: note('openSchedulesModal'),
    openDailyReportModal: note('openDailyReportModal'),
    openShortcutsModal: note('openShortcutsModal'),
    openPalette: note('openPalette'),
    showAgents: note('showAgents'),
    showTasks: note('showTasks'),
    searchTasks: note('searchTasks'),
    showApproval: note('showApproval'),
    selectAgent: (step) => calls.push(`selectAgent:${step}`),
    togglePin: note('togglePin'),
    cycleTheme: note('cycleTheme'),
    ...patch,
  };
  return { calls, context };
};

describe('shortcut commands', () => {
  test('open their dialogs in the full office', () => {
    const { calls, context } = setup();
    runCommand('ask-president', context);
    runCommand('open-settings', context);
    runCommand('next-agent', context);
    expect(calls).toEqual(['askPresident', 'openSettingsModal', 'selectAgent:1']);
  });

  test('bring the full office back before opening a dialog', () => {
    const { calls, context } = setup({ mode: 'mini' });
    runCommand('ask-president', context);
    runCommand('show-tasks', context);
    expect(calls).toEqual(['mode:full', 'askPresident']);
  });

  test('leave an open dialog alone except for Escape and harmless toggles', () => {
    const { calls, context } = setup({ modalOpen: true });
    runCommand('ask-president', context);
    runCommand('toggle-mini', context);
    runCommand('cycle-theme', context);
    runCommand('escape', context);
    expect(calls).toEqual(['cycleTheme', 'closeModal']);
  });

  test('wait for the office to load, except the local shortcut list', () => {
    const { calls, context } = setup({ ready: false });
    runCommand('open-settings', context);
    runCommand('open-shortcuts', context);
    runCommand('refresh', context);
    expect(calls).toEqual(['openShortcutsModal', 'refresh']);
  });
});

describe('stepping through agents', () => {
  const office = snapshot();
  const ids = (from: string | null, step: 1 | -1) =>
    stepAgentId(office.teams, office.agents, from, step);

  test('starts at either end and wraps around', () => {
    const first = ids(null, 1);
    const last = ids(null, -1);
    expect(first).not.toBeNull();
    expect(ids(last, 1)).toBe(first);
    expect(ids(first, -1)).toBe(last);
  });

  test('has nothing to pick in an empty office', () => {
    expect(stepAgentId([], [], null, 1)).toBeNull();
  });
});
