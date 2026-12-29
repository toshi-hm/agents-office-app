import type { WindowMode } from '@agents-office-app/domain';
import type { TrayState } from '../office/tray-state.ts';
import type { ShortcutCommand } from '../shell/shortcuts.ts';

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
  /** Opens a pull request on GitHub in the default browser. */
  openPullRequest(url: string): Promise<boolean>;
  pickWorkspaceDirectory(defaultPath?: string): Promise<string | null>;
  /** Full paths of the picked files; null when the host gives no paths (browser preview). */
  pickAttachmentFiles(): Promise<string[] | null>;
  /** Files dropped from Finder, with where they landed in page pixels. The browser never calls. */
  onFileDrop(handler: (paths: string[], x: number, y: number) => void): () => void;
  /** Resolves false when the host cannot open System Settings (browser preview). */
  openFullDiskAccessSettings(): Promise<boolean>;
  updateTrayState(state: TrayState): Promise<void>;
  onWindowModeChanged(handler: (mode: WindowMode) => void): () => void;
  /** The window was closed to the menu bar; the page keeps running unseen. */
  onWindowHidden(handler: () => void): () => void;
  /** The newer version that can be installed, or null. */
  checkForUpdate(): Promise<string | null>;
  /** Downloads and installs the newest version; it runs from the next launch. */
  installUpdate(): Promise<void>;
  restartApp(): Promise<void>;
  /** How much of the update has arrived, in percent. */
  onUpdateProgress(handler: (percent: number) => void): () => void;
  /** A command picked from the app menu or the menu bar icon. */
  onMenuCommand(handler: (command: ShortcutCommand) => void): () => void;
  /** The keys to show next to the app menu items; null shows none. */
  setMenuShortcuts(shortcuts: Readonly<Record<ShortcutCommand, string | null>>): Promise<void>;
};

export type TauriBridge = BridgeCommands & { isNative: boolean };
