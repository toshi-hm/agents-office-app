export type ModalState =
  | Readonly<{ type: 'task'; agentId?: string | undefined }>
  | Readonly<{ type: 'agent'; agentId?: string | undefined }>
  | Readonly<{ type: 'settings' }>
  | Readonly<{ type: 'schedules' }>
  | Readonly<{ type: 'projects' }>
  | Readonly<{ type: 'shortcuts' }>
  | null;

export type SidebarTab = 'agents' | 'tasks';
export type InspectorTab = 'quick' | 'conversation' | 'settings';
