import { describe, expect, test } from 'bun:test';
import {
  createTauriBridge,
  getBrowserBackendConfig,
  isTauriRuntime,
} from './infrastructure/tauri/index.ts';
import { DEFAULT_SHORTCUTS, menuAccelerators } from './domain/shell/shortcuts.ts';

const nativeBridge = () => {
  const calls: [string, unknown][] = [];
  const handlers = new Map<string, (event: { payload: unknown }) => void>();
  const stopped: string[] = [];
  const bridge = createTauriBridge({
    scope: { __TAURI_INTERNALS__: {} },
    invoke: async (command, args) => {
      calls.push([command, args]);
      if (command === 'get_backend_config') {
        return { baseUrl: 'http://127.0.0.1:5000/', token: 't', platform: 'macos' };
      }
      if (command === 'set_window_mode') return { mode: args?.['mode'] };
      if (command === 'set_always_on_top') return { enabled: args?.['enabled'] };
      if (command === 'check_for_update') return '0.3.0';
      if (command === 'pick_workspace_directory') return '/picked';
      if (command === 'pick_attachment_files') return ['/a.png', 3];
      return undefined;
    },
    listen: async (event, handler) => {
      handlers.set(event, handler);
      return () => stopped.push(event);
    },
  });
  return { bridge, calls, handlers, stopped };
};

describe('runtime detection', () => {
  test('looks for the Tauri v2 marker', () => {
    expect(isTauriRuntime({ __TAURI_INTERNALS__: {} })).toBe(true);
    expect(isTauriRuntime({})).toBe(false);
    expect(isTauriRuntime(undefined)).toBe(false);
  });
});

describe('native bridge', () => {
  test('calls the contract commands with their exact payloads', async () => {
    const { bridge, calls } = nativeBridge();
    expect(await bridge.getBackendConfig()).toEqual({
      baseUrl: 'http://127.0.0.1:5000',
      token: 't',
    });
    expect(await bridge.setWindowMode('mini')).toBe('mini');
    expect(await bridge.setAlwaysOnTop(true)).toBe(true);
    await bridge.sendNativeNotification('題', '本文');
    expect(await bridge.openPathInFinder('/a')).toBe(true);
    expect(await bridge.openPathInTerminal('/b')).toBe(true);
    expect(await bridge.openPullRequest('https://github.com/o/r/pull/1')).toBe(true);
    expect(await bridge.openFullDiskAccessSettings()).toBe(true);
    expect(await bridge.pickWorkspaceDirectory('/c')).toBe('/picked');
    await bridge.pickWorkspaceDirectory();
    expect(await bridge.pickAttachmentFiles()).toEqual(['/a.png']);
    const trayState = {
      status: 'ready' as const,
      summary: {
        slotsUsed: 2,
        slotsTotal: 4,
        runningCount: 2,
        pendingApprovals: 1,
        errorCount: 0,
        runningTasks: 1,
        queuedTasks: 1,
        waitingApprovalTasks: 1,
      },
      activeTasks: [{ agentName: '社員a1', title: '仕事t1', statusLabel: '承認待ち' }],
      hiddenActiveTaskCount: 0,
      agents: [{ displayName: '社員a1', activityLabel: '承認待ち' }],
    };
    await bridge.updateTrayState(trayState);
    expect(await bridge.checkForUpdate()).toBe('0.3.0');
    await bridge.installUpdate();
    await bridge.restartApp();
    await bridge.setMenuShortcuts(menuAccelerators(DEFAULT_SHORTCUTS));
    expect(calls).toEqual([
      ['get_backend_config', {}],
      ['set_window_mode', { mode: 'mini' }],
      ['set_always_on_top', { enabled: true }],
      ['send_native_notification', { title: '題', body: '本文' }],
      ['open_path_in_finder', { path: '/a' }],
      ['open_path_in_terminal', { path: '/b' }],
      ['open_pull_request', { url: 'https://github.com/o/r/pull/1' }],
      ['open_full_disk_access_settings', {}],
      ['pick_workspace_directory', { defaultPath: '/c' }],
      ['pick_workspace_directory', {}],
      ['pick_attachment_files', {}],
      ['update_tray_state', { state: trayState }],
      ['check_for_update', {}],
      ['install_update', {}],
      ['restart_app', {}],
      ['set_menu_shortcuts', { shortcuts: menuAccelerators(DEFAULT_SHORTCUTS) }],
    ]);
  });

  test('forwards only valid shell events', async () => {
    const { bridge, handlers } = nativeBridge();
    const seen: string[] = [];
    bridge.onWindowModeChanged((mode) => seen.push(mode));
    bridge.onMenuCommand((action) => seen.push(action));
    bridge.onUpdateProgress((percent) => seen.push(String(percent)));
    await Promise.resolve();
    handlers.get('office:window-mode-changed')!({ payload: 'mini' });
    handlers.get('office:window-mode-changed')!({ payload: 'huge' });
    handlers.get('office:menu-command')!({ payload: 'new-task' });
    handlers.get('office:menu-command')!({ payload: 'open-settings' });
    handlers.get('office:menu-command')!({ payload: 'quit' });
    handlers.get('office:update-progress')!({ payload: 40 });
    expect(seen).toEqual(['mini', 'new-task', 'open-settings', '40']);
  });

  test('reports dropped files in page pixels', async () => {
    const { bridge, handlers } = nativeBridge();
    const seen: unknown[] = [];
    bridge.onFileDrop((paths, x, y) => seen.push([paths, x, y]));
    await Promise.resolve();
    const scale = globalThis.devicePixelRatio || 1;
    handlers.get('tauri://drag-drop')!({
      payload: { paths: ['/x.txt'], position: { x: 20 * scale, y: 10 * scale } },
    });
    handlers.get('tauri://drag-drop')!({ payload: { paths: [], position: { x: 1, y: 1 } } });
    handlers.get('tauri://drag-drop')!({ payload: { paths: ['/y'] } });
    expect(seen).toEqual([[['/x.txt'], 20, 10]]);
  });

  test('unlistens even when disposed before registration resolves', async () => {
    const { bridge, handlers, stopped } = nativeBridge();
    const seen: string[] = [];
    const dispose = bridge.onMenuCommand((action) => seen.push(action));
    dispose();
    await new Promise((resolve) => setTimeout(resolve, 0));
    handlers.get('office:menu-command')!({ payload: 'refresh' });
    expect(stopped).toEqual(['office:menu-command']);
    expect(seen).toEqual([]);
  });
});

describe('browser fallback', () => {
  const bridge = createTauriBridge({
    scope: {},
    env: {},
    invoke: async () => {
      throw new Error('must not be called');
    },
  });

  test('uses the default backend address', async () => {
    expect(await bridge.getBackendConfig()).toEqual({
      baseUrl: 'http://127.0.0.1:4318',
      token: '',
    });
  });

  test('honours the Vite environment', () => {
    expect(
      getBrowserBackendConfig({
        VITE_AGENTS_OFFICE_URL: 'http://127.0.0.1:9999/',
        VITE_AGENTS_OFFICE_TOKEN: 'dev',
      }),
    ).toEqual({ baseUrl: 'http://127.0.0.1:9999', token: 'dev' });
  });

  test('never invokes native commands', async () => {
    expect(bridge.isNative).toBe(false);
    expect(await bridge.setWindowMode('mini')).toBe('mini');
    expect(await bridge.setAlwaysOnTop(true)).toBe(true);
    expect(await bridge.checkForUpdate()).toBeNull();
    expect(await bridge.openPathInFinder('/a')).toBe(false);
    expect(await bridge.openPathInTerminal('/a')).toBe(false);
    expect(await bridge.openPullRequest('https://github.com/o/r/pull/1')).toBe(false);
    expect(await bridge.pickWorkspaceDirectory()).toBeNull();
    expect(await bridge.pickAttachmentFiles()).toBeNull();
    bridge.onFileDrop(() => {})();
    await bridge.updateTrayState({ status: 'loading' });
    await bridge.sendNativeNotification('a', 'b');
    bridge.onMenuCommand(() => {})();
    await bridge.setMenuShortcuts(menuAccelerators(DEFAULT_SHORTCUTS));
  });
});
