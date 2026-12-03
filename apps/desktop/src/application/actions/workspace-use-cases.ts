import type { ActionContext } from './action-context.ts';
import type { OfficeActions } from './office-actions.ts';

export const createWorkspaceUseCases = ({
  bridge,
  run,
  push,
}: ActionContext): Pick<OfficeActions, 'openInFinder' | 'openInTerminal'> => {
  const openPath = (key: 'finder' | 'terminal', path: string) => {
    void run(`open:${key}`, async () => {
      const opened =
        key === 'finder'
          ? await bridge.openPathInFinder(path)
          : await bridge.openPathInTerminal(path);
      if (!opened) {
        push({ tone: 'info', title: 'ブラウザプレビューでは開けません', body: path });
      }
    });
  };
  return {
    openInFinder: (path) => openPath('finder', path),
    openInTerminal: (path) => openPath('terminal', path),
  };
};
