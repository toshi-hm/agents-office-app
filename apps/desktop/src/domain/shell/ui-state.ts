import type { TaskForm } from '../task/task-form.ts';

export type ModalState =
  | Readonly<{ type: 'task'; agentId?: string | undefined; initialForm?: TaskForm }>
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
