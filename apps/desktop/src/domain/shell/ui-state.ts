import type { RelayStep } from '@agents-office-app/domain';
import type { TaskForm } from '../task/task-form.ts';

/** What was written in a quick form, carried over to the full one. */
export type QuickRequest = Readonly<{
  prompt: string;
  relay: readonly RelayStep[];
  projectId: string;
  attached: readonly string[];
  /** Told once it was sent from there, so the quick form does not keep it. */
  onSent: () => void;
}>;

export type ModalState =
  | Readonly<{
      type: 'task';
      agentId?: string | undefined;
      initialForm?: TaskForm;
      quick?: QuickRequest | undefined;
    }>
  | Readonly<{ type: 'agent'; agentId?: string | undefined }>
  | Readonly<{ type: 'settings' }>
  | Readonly<{ type: 'schedules' }>
  | Readonly<{ type: 'daily-report' }>
  | Readonly<{ type: 'projects' }>
  | Readonly<{ type: 'worktrees'; projectId: string; focusTarget?: string | undefined }>
  | Readonly<{ type: 'shortcuts' }>
  | Readonly<{ type: 'palette' }>
  | null;

export type SidebarTab = 'agents' | 'tasks';
export type InspectorTab = 'quick' | 'conversation' | 'settings';
