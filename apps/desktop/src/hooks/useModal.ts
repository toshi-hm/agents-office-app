import { useCallback, useState } from 'react';
import type { OfficeSnapshot } from '@agents-office-app/domain';

export type ModalState =
  | Readonly<{ type: 'task'; agentId?: string | undefined }>
  | Readonly<{ type: 'agent'; agentId?: string | undefined }>
  | Readonly<{ type: 'settings' }>
  | Readonly<{ type: 'schedules' }>
  | null;

/** Which form dialog is open. */
export function useModal(snapshot: OfficeSnapshot | null) {
  const [modal, setModal] = useState<ModalState>(null);
  const openTaskModal = useCallback(
    (agentId?: string) => {
      if (!snapshot) return;
      setModal({ type: 'task', agentId });
    },
    [snapshot],
  );
  const openAgentModal = useCallback(
    (agentId?: string) => setModal({ type: 'agent', agentId }),
    [],
  );
  const openSettingsModal = useCallback(() => setModal({ type: 'settings' }), []);
  const openSchedulesModal = useCallback(() => setModal({ type: 'schedules' }), []);
  const closeModal = useCallback(() => setModal(null), []);
  return { modal, openTaskModal, openAgentModal, openSettingsModal, openSchedulesModal, closeModal };
}
