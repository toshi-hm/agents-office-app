import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExecutionLog } from '@agents-office-app/domain';
import type { SidebarTab } from '../components/molecules/SidebarTabs.tsx';
import type { OfficeStore } from '../lib/api/office-store.ts';
import type { OfficeState } from '../lib/api/store-state.ts';
import { getPendingApprovals } from '../lib/view/summaries.ts';

const NO_LOGS: readonly ExecutionLog[] = [];

/** The selected agent, its logs and the sidebar tab. */
export function useOfficeSelection(store: OfficeStore, state: OfficeState) {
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
      if (current !== id) setTaskId(null);
      return id;
    });
  }, []);
  const tasks = snapshot?.tasks;
  const openTask = useCallback(
    (id: string) => {
      const task = tasks?.find((candidate) => candidate.id === id);
      if (!task) return;
      navigation.current += 1;
      setDeskVisit(null);
      setSelectedId(task.agentId);
      setTaskId(task.id);
      setTaskOpens((count) => count + 1);
    },
    [tasks],
  );
  /** Shows a request that may not be in the snapshot yet, such as one just created. */
  // The desk visit stays: the camera keeps following the agent who just received the work.
  const showTask = useCallback((agentId: string, id: string) => {
    navigation.current += 1;
    setSelectedId(agentId);
    setTaskId(id);
    setTaskOpens((count) => count + 1);
  }, []);
  const visitDesk = useCallback((agentId: string) => {
    navigation.current += 1;
    setDeskVisit({ agentId });
    setSelectedId((current) => {
      if (current !== agentId) setTaskId(null);
      return agentId;
    });
  }, []);
  const [tab, setTab] = useState<SidebarTab>('agents');

  const selected = snapshot?.agents.find((agent) => agent.id === selectedId) ?? null;
  // Drop a selection that points at an agent which no longer exists.
  useEffect(() => {
    if (selectedId && snapshot && !selected) setSelectedId(null);
  }, [selectedId, snapshot, selected]);

  const live = connection === 'live';
  useEffect(() => {
    if (selectedId) void store.loadAgentLogs(selectedId);
  }, [selectedId, live, store]);

  useEffect(() => {
    if (taskId) void store.loadTaskLogs(taskId);
  }, [taskId, live, store]);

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
    taskOpens,
    openTask,
    showTask,
    navigationMark,
    noteNavigation,
    selectedLogs: (selectedId ? state.logs[selectedId] : undefined) ?? NO_LOGS,
    tab,
    setTab,
    showNextApproval,
  };
}

export type OfficeSelection = ReturnType<typeof useOfficeSelection>;
