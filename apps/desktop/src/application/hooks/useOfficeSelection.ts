import { useCallback, useEffect, useRef, useState } from 'react';
import { isReservationWaiting, type ExecutionLog } from '@agents-office-app/domain';
import { getPendingApprovals } from '../../domain/approval/pending-approvals.ts';
import type { OfficeState } from '../../domain/office/office-state.ts';
import { getCurrentTask } from '../../domain/task/task-filter.ts';
import type { OfficeStore } from '../../domain/ports/office-repository.ts';
import type { SidebarTab } from '../../domain/shell/ui-state.ts';

const NO_LOGS: readonly ExecutionLog[] = [];

/** The selected agent, its logs and the sidebar tab. */
export const useOfficeSelection = (store: OfficeStore, state: OfficeState) => {
  const { snapshot, connection } = state;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deskVisit, setDeskVisit] = useState<{ agentId: string } | null>(null);
  /** The request whose conversation the inspector shows; null shows the agent's current one. */
  const [taskId, setTaskId] = useState<string | null>(null);
  /** Counts explicit opens, so opening the same request again still brings its conversation up. */
  const [taskOpens, setTaskOpens] = useState(0);
  /** Moves on whenever the user picks something, so late results do not pull the view back. */
  const navigation = useRef(0);
  const navigationMark = useCallback(() => navigation.current, []);
  /** For choices that stay inside a panel, such as switching the inspector's tab. */
  const noteNavigation = useCallback(() => {
    navigation.current += 1;
  }, []);
  const select = useCallback((id: string | null) => {
    navigation.current += 1;
    setDeskVisit(null);
    setSelectedId((current) => {
      // Without an agent, a request of a deleted one may still be open.
      if (current !== id || id === null) setTaskId(null);
      return id;
    });
  }, []);
  const tasks = snapshot?.tasks;
  const agents = snapshot?.agents;
  const openTask = useCallback(
    (id: string) => {
      const task = tasks?.find((candidate) => candidate.id === id);
      if (!task) return;
      navigation.current += 1;
      setDeskVisit(null);
      // The request of a deleted agent opens on its own, to be read (#221).
      setSelectedId(agents?.some((agent) => agent.id === task.agentId) ? task.agentId : null);
      setTaskId(task.id);
      setTaskOpens((count) => count + 1);
    },
    [tasks, agents],
  );
  /** Shows a request that may not be in the snapshot yet, such as one just created. */
  // The desk visit stays: the camera keeps following the agent who just received the work.
  const showTask = useCallback((agentId: string, id: string) => {
    navigation.current += 1;
    setSelectedId(agentId);
    setTaskId(id);
    setTaskOpens((count) => count + 1);
  }, []);
  /**
   * While nothing is chosen the view follows the agent's current request. Once a reply is being
   * written it stays, so a request that starts meanwhile takes neither the draft nor the reply box.
   */
  const holdTask = useCallback((id: string) => setTaskId((current) => current ?? id), []);
  const visitDesk = useCallback((agentId: string) => {
    navigation.current += 1;
    setDeskVisit({ agentId });
    setSelectedId((current) => {
      if (current !== agentId) setTaskId(null);
      return agentId;
    });
  }, []);
  const [tab, setTab] = useState<SidebarTab>('agents');
  const waiting = snapshot?.schedules?.some(isReservationWaiting) ?? false;
  useEffect(() => {
    if (waiting) setTab('tasks');
  }, [waiting]);

  const selected = snapshot?.agents.find((agent) => agent.id === selectedId) ?? null;
  // Drop a selection that points at an agent which no longer exists.
  useEffect(() => {
    if (!selectedId || !snapshot || selected) return;
    setSelectedId(null);
    setTaskId(null);
  }, [selectedId, snapshot, selected]);

  const shownTaskId =
    taskId ?? (selectedId && tasks ? getCurrentTask(tasks, selectedId)?.id : null) ?? null;
  const logOwner = selectedId ?? tasks?.find((task) => task.id === taskId)?.agentId;
  const live = connection === 'live';
  useEffect(() => {
    if (selectedId) void store.loadAgentLogs(selectedId);
  }, [selectedId, live, store]);

  useEffect(() => {
    if (shownTaskId) void store.loadTaskLogs(shownTaskId);
  }, [shownTaskId, live, store]);

  const showNextApproval = () => {
    const next = snapshot ? getPendingApprovals(snapshot.approvals)[0] : undefined;
    select(next?.agentId ?? null);
  };

  return {
    selectedId,
    setSelectedId: select,
    deskVisit,
    visitDesk,
    selected,
    taskId,
    shownTaskId,
    taskOpens,
    openTask,
    showTask,
    holdTask,
    navigationMark,
    noteNavigation,
    selectedLogs: (logOwner ? state.logs[logOwner] : undefined) ?? NO_LOGS,
    tab,
    setTab,
    showNextApproval,
  };
};

export type OfficeSelection = ReturnType<typeof useOfficeSelection>;
