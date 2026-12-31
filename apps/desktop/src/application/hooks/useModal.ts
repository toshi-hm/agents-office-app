import { useCallback, useState } from 'react';
import type { OfficeSnapshot, Task } from '@agents-office-app/domain';
import { taskFormFromTask } from '../../domain/task/task-form.ts';
import type { ModalState, QuickRequest } from '../../domain/shell/ui-state.ts';

export type { ModalState };

/** Which form dialog is open. */
export const useModal = (snapshot: OfficeSnapshot | null) => {
  const [modal, setModal] = useState<ModalState>(null);
  const openTaskModal = useCallback(
    (agentId?: string, source?: Task, quick?: QuickRequest) => {
      if (!snapshot) return;
      setModal({
        type: 'task',
        agentId,
        quick,
        ...(source ? { initialForm: taskFormFromTask(source) } : {}),
      });
    },
    [snapshot],
  );
  const openAgentModal = useCallback(
    (agentId?: string) => setModal({ type: 'agent', agentId }),
    [],
  );
  const openSettingsModal = useCallback(() => setModal({ type: 'settings' }), []);
  const openSchedulesModal = useCallback(() => setModal({ type: 'schedules' }), []);
  const openDailyReportModal = useCallback(() => setModal({ type: 'daily-report' }), []);
  const openProjectsModal = useCallback(() => setModal({ type: 'projects' }), []);
  const openWorktreesModal = useCallback(
    (projectId: string, focusTarget?: string) =>
      setModal({ type: 'worktrees', projectId, focusTarget }),
    [],
  );
  const openShortcutsModal = useCallback(() => setModal({ type: 'shortcuts' }), []);
  const openPalette = useCallback(() => setModal({ type: 'palette' }), []);
  const closeModal = useCallback(() => setModal(null), []);
  return {
    modal,
    openTaskModal,
    openAgentModal,
    openSettingsModal,
    openSchedulesModal,
    openDailyReportModal,
    openProjectsModal,
    openWorktreesModal,
    openShortcutsModal,
    openPalette,
    closeModal,
  };
};
