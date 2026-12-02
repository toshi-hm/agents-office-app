import { useMemo } from 'react';
import type { OfficeActions } from '../components/actions.ts';
import type { ActionContext } from '../lib/actions/context.ts';
import { createOfficeAdminActions } from '../lib/actions/office-admin-actions.ts';
import { createTaskActions } from '../lib/actions/task-actions.ts';
import { createWorkspaceActions } from '../lib/actions/workspace-actions.ts';

/** Every user intent of both layouts, rebuilt whenever the busy set changes. */
export function useOfficeActions({
  busy,
  openTaskModal,
  openAgentModal,
  openSettingsModal,
  openTask,
  ...context
}: ActionContext & {
  openTask: OfficeActions['openTask'];
  busy: ReadonlySet<string>;
  openTaskModal: OfficeActions['openTaskModal'];
  openAgentModal: OfficeActions['openAgentModal'];
  openSettingsModal: OfficeActions['openSettingsModal'];
}): OfficeActions {
  const { api, store, bridge, run, push, select, visitDesk, showTask, navigationMark } = context;
  return useMemo<OfficeActions>(() => {
    const shared = { api, store, bridge, run, push, select, visitDesk, showTask, navigationMark };
    return {
      select,
      openTask,
      ...createTaskActions(shared),
      ...createOfficeAdminActions(shared),
      ...createWorkspaceActions(shared),
      openTaskModal,
      openAgentModal,
      openSettingsModal,
      isBusy: (key) => busy.has(key),
    };
  }, [
    api,
    store,
    bridge,
    run,
    push,
    select,
    visitDesk,
    showTask,
    navigationMark,
    busy,
    openTaskModal,
    openAgentModal,
    openSettingsModal,
    openTask,
  ]);
}
