import type { WindowMode } from '@agents-office-app/domain';

export type TrayAction = 'new-task' | 'toggle-mini' | 'refresh';

export type TraySummary = Readonly<{
  slotsUsed: number;
  slotsTotal: number;
  runningCount: number;
  pendingApprovals: number;
  errorCount: number;
  runningTasks: number;
  queuedTasks: number;
  waitingApprovalTasks: number;
}>;

export type TrayTaskItem = Readonly<{
  agentName: string;
  title: string;
  statusLabel: string;
}>;

export type TrayAgentItem = Readonly<{
  displayName: string;
  activityLabel: string;
}>;

export type TrayState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'reconnecting' }>
  | Readonly<{ status: 'offline' }>
  | Readonly<{
      status: 'ready';
      summary: TraySummary;
      activeTasks: readonly TrayTaskItem[];
      hiddenActiveTaskCount: number;
      agents: readonly TrayAgentItem[];
    }>;

export type BackendConfig = Readonly<{ baseUrl: string; token: string }>;

export type InvokeFn = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
export type ListenFn = (
  event: string,
  handler: (event: { payload: unknown }) => void,
) => Promise<() => void>;

export type BridgeDependencies = Readonly<{
  /** The global object probed for the Tauri runtime marker. */
  scope?: object | undefined;
  env?: Readonly<Record<string, unknown>> | undefined;
  invoke?: InvokeFn | undefined;
  listen?: ListenFn | undefined;
}>;

/** What the app may ask of its host window, native or browser. */
export type BridgeCommands = {
  getBackendConfig(): Promise<BackendConfig>;
  setWindowMode(mode: WindowMode): Promise<WindowMode>;
  setAlwaysOnTop(enabled: boolean): Promise<boolean>;
  sendNativeNotification(title: string, body: string): Promise<void>;
  /** Resolves false when the host cannot open Finder (browser preview). */
  openPathInFinder(path: string): Promise<boolean>;
  openPathInTerminal(path: string): Promise<boolean>;
  pickWorkspaceDirectory(defaultPath?: string): Promise<string | null>;
  /** Resolves false when the host cannot open System Settings (browser preview). */
  openFullDiskAccessSettings(): Promise<boolean>;
  updateTrayState(state: TrayState): Promise<void>;
  onWindowModeChanged(handler: (mode: WindowMode) => void): () => void;
  onTrayAction(handler: (action: TrayAction) => void): () => void;
};

export type TauriBridge = BridgeCommands & { isNative: boolean };
