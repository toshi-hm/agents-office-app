import { useMemo } from 'react';
import type { ActionContext } from '../actions/action-context.ts';
import { createAdminUseCases } from '../actions/admin-use-cases.ts';
import type { OfficeActions } from '../actions/office-actions.ts';
import { createTaskUseCases } from '../actions/task-use-cases.ts';
import { createWorkspaceUseCases } from '../actions/workspace-use-cases.ts';

/** Every user intent of both layouts, rebuilt whenever the busy set changes. */
export const useOfficeActions = ({
  busy,
  openTaskModal,
  openAgentModal,
  openSettingsModal,
  openWorktreesModal,
  openTask,
  ...context
}: ActionContext & {
  openTask: OfficeActions['openTask'];
  busy: ReadonlySet<string>;
  openTaskModal: OfficeActions['openTaskModal'];
  openAgentModal: OfficeActions['openAgentModal'];
  openSettingsModal: OfficeActions['openSettingsModal'];
  openWorktreesModal: OfficeActions['openWorktreesModal'];
}): OfficeActions => {
  const { api, store, bridge, run, push, select, visitDesk, showTask, navigationMark } = context;
  return useMemo<OfficeActions>(() => {
    const shared = { api, store, bridge, run, push, select, visitDesk, showTask, navigationMark };
    return {
      select,
      openTask,
      ...createTaskUseCases(shared),
      ...createAdminUseCases(shared),
      ...createWorkspaceUseCases(shared),
      openTaskModal,
      openAgentModal,
      openSettingsModal,
      openWorktreesModal,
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
    openWorktreesModal,
    openTask,
  ]);
};
