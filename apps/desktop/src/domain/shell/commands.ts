import type { WindowMode } from '@agents-office-app/domain';
import type { ShortcutAction } from './shortcuts.ts';

export type CommandContext = Readonly<{
  mode: WindowMode;
  modalOpen: boolean;
  ready: boolean;
  closeModal: () => void;
  clearSelection: () => void;
  refresh: () => void;
  changeMode: (next: WindowMode, after: () => void) => void;
  openTaskModal: () => void;
  askPresident: () => void;
  openAgentModal: () => void;
  openSettingsModal: () => void;
  openSchedulesModal: () => void;
  openDailyReportModal: () => void;
  openShortcutsModal: () => void;
  openPalette: () => void;
  showAgents: () => void;
  showTasks: () => void;
  searchTasks: () => void;
  showApproval: () => void;
  selectAgent: (step: 1 | -1) => void;
  togglePin: () => void;
  cycleTheme: () => void;
}>;

/** Commands that change no dialog, so they run even while one is open. */
export const RUNS_OVER_DIALOGS: ReadonlySet<ShortcutAction> = new Set([
  'refresh',
  'cycle-theme',
  'toggle-pin',
]);

type Opener = (context: CommandContext) => void;

/** Commands that open a dialog; dialogs live in the full office only. */
const DIALOGS: Partial<Record<ShortcutAction, Opener>> = {
  'new-task': (context) => context.openTaskModal(),
  'ask-president': (context) => context.askPresident(),
  'new-agent': (context) => context.openAgentModal(),
  'open-settings': (context) => context.openSettingsModal(),
  'open-schedules': (context) => context.openSchedulesModal(),
  'open-daily-report': (context) => context.openDailyReportModal(),
  'open-shortcuts': (context) => context.openShortcutsModal(),
  'open-palette': (context) => context.openPalette(),
};

/** Commands that move around the full office's panels. */
const PANELS: Partial<Record<ShortcutAction, Opener>> = {
  'show-agents': (context) => context.showAgents(),
  'show-tasks': (context) => context.showTasks(),
  'search-tasks': (context) => context.searchTasks(),
  'show-approval': (context) => context.showApproval(),
  'next-agent': (context) => context.selectAgent(1),
  'previous-agent': (context) => context.selectAgent(-1),
};

/** What a keyboard shortcut or menu item does in the current screen. */
export const runCommand = (command: ShortcutAction, context: CommandContext): void => {
  const { mode, modalOpen, closeModal } = context;
  if (command === 'escape') {
    if (modalOpen) closeModal();
    else context.clearSelection();
    return;
  }
  if (command === 'refresh') {
    context.refresh();
    return;
  }
  if (command === 'cycle-theme') {
    context.cycleTheme();
    return;
  }
  if (command === 'toggle-pin') {
    context.togglePin();
    return;
  }
  // An open dialog holds typed text; only Escape or its own buttons may discard it.
  if (modalOpen) return;
  if (command === 'toggle-mini') {
    context.changeMode(mode === 'full' ? 'mini' : 'full', closeModal);
    return;
  }
  // The shortcut list is stored on this Mac, so it opens before the office has loaded.
  if (!context.ready && command !== 'open-shortcuts') return;
  const open = DIALOGS[command];
  if (open) {
    if (mode === 'mini') context.changeMode('full', () => open(context));
    else open(context);
    return;
  }
  const panel = PANELS[command];
  if (panel && mode === 'full') panel(context);
};
