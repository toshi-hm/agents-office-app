/** Command names and payloads follow docs/architecture/api-contract.md. */
import type { WindowMode } from '@agents-office-app/domain';
import type {
  BackendConfig,
  BridgeCommands,
  InvokeFn,
  ListenFn,
} from '../../domain/ports/desktop-bridge.ts';
import type { TrayAction } from '../../domain/shell/commands.ts';
import { subscribeToEvent } from './subscribe.ts';

const TRAY_ACTIONS: readonly string[] = ['new-task', 'toggle-mini', 'refresh'];

export const createNativeBridge = (invoke: InvokeFn, listen: ListenFn): BridgeCommands => ({
  getBackendConfig: async () => {
    const config = (await invoke('get_backend_config', {})) as BackendConfig;
    if (!config?.baseUrl) throw new Error('バックエンドの接続情報を取得できませんでした');
    return { baseUrl: config.baseUrl.replace(/\/+$/, ''), token: config.token };
  },

  setWindowMode: async (mode) => {
    const result = (await invoke('set_window_mode', { mode })) as { mode: WindowMode };
    return result.mode;
  },

  setAlwaysOnTop: async (enabled) => {
    const result = (await invoke('set_always_on_top', { enabled })) as { enabled: boolean };
    return result.enabled;
  },

  sendNativeNotification: async (title, body) => {
    await invoke('send_native_notification', { title, body });
  },

  openPathInFinder: async (path) => {
    await invoke('open_path_in_finder', { path });
    return true;
  },

  openPathInTerminal: async (path) => {
    await invoke('open_path_in_terminal', { path });
    return true;
  },

  openFullDiskAccessSettings: async () => {
    await invoke('open_full_disk_access_settings', {});
    return true;
  },

  pickWorkspaceDirectory: async (defaultPath) => {
    const picked = await invoke('pick_workspace_directory', defaultPath ? { defaultPath } : {});
    return typeof picked === 'string' && picked ? picked : null;
  },

  updateTrayState: async (state) => {
    await invoke('update_tray_state', { state });
  },

  onWindowModeChanged: (handler) =>
    subscribeToEvent(listen, 'office:window-mode-changed', (payload) => {
      if (payload === 'full' || payload === 'mini') handler(payload);
    }),

  onWindowHidden: (handler) => subscribeToEvent(listen, 'office:window-hidden', () => handler()),

  checkForUpdate: async () => {
    const version = await invoke('check_for_update', {});
    return typeof version === 'string' ? version : null;
  },

  installUpdate: async () => {
    await invoke('install_update', {});
  },

  restartApp: async () => {
    await invoke('restart_app', {});
  },

  onUpdateProgress: (handler) =>
    subscribeToEvent(listen, 'office:update-progress', (payload) => {
      if (typeof payload === 'number') handler(payload);
    }),

  onTrayAction: (handler) =>
    subscribeToEvent(listen, 'office:tray-action', (payload) => {
      if (typeof payload === 'string' && TRAY_ACTIONS.includes(payload)) {
        handler(payload as TrayAction);
      }
    }),
});
