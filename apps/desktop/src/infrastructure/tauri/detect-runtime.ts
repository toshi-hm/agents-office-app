export const isTauriRuntime = (scope: object | undefined = globalThis.window): boolean =>
  scope !== undefined && '__TAURI_INTERNALS__' in scope;
