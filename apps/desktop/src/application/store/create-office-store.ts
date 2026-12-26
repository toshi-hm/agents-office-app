/** Keeps the live office state: REST snapshots plus the SSE stream. */
import { applyEvent } from '../../domain/office/office-events.ts';
import type { EventContext } from '../../domain/office/office-events.ts';
import {
  createBudgetNotifier,
  createNotifier,
  snapshotNotifications,
} from '../../domain/office/office-notifications.ts';
import type { OfficeNotification } from '../../domain/office/office-notifications.ts';
import { appendLogs } from '../../domain/office/office-state.ts';
import type { OfficeRepository, OfficeStore } from '../../domain/ports/office-repository.ts';
import { createBrowserEventSource } from '../../infrastructure/api/event-source.ts';
import type { EventSourceLike } from '../../infrastructure/api/event-source.ts';
import { createSseConnection } from '../../infrastructure/api/sse-connection.ts';
import { createCoalescedTask, defaultTimers } from '../../infrastructure/api/timers.ts';
import type { Timers } from '../../infrastructure/api/timers.ts';
import { createLogQueue } from './log-queue.ts';
import { createStateContainer } from './state-container.ts';

const REFRESH_DEBOUNCE_MS = 150;

export type OfficeStoreOptions = Readonly<{
  api: OfficeRepository;
  createEventSource?: (url: string) => EventSourceLike;
  onNotify?: (notification: OfficeNotification) => void;
  timers?: Timers;
}>;

export const createOfficeStore = ({
  api,
  createEventSource = createBrowserEventSource,
  onNotify,
  timers = defaultTimers,
}: OfficeStoreOptions): OfficeStore => {
  const container = createStateContainer();
  const { getState, set } = container;
  const notifyBudget = createBudgetNotifier(onNotify);
  const notifyOnce = createNotifier(onNotify);
  const applySnapshot = (snapshot: Parameters<typeof container.applySnapshot>[0]) => {
    const previous = getState().snapshot;
    container.applySnapshot(snapshot);
    if (getState().snapshot !== snapshot) return;
    notifyBudget(snapshot);
    for (const [key, notification] of snapshotNotifications(previous, snapshot)) {
      notifyOnce(key, notification);
    }
  };

  const refresh = async (): Promise<void> => {
    const current = connection.generation();
    try {
      const snapshot = await api.getSnapshot();
      if (current === connection.generation()) applySnapshot(snapshot);
    } catch (error) {
      if (current === connection.generation()) {
        set({ error: error instanceof Error ? error.message : String(error) });
      }
    }
  };

  /** The request whose conversation is open; its older lines stay loaded. */
  let shownTaskId: string | null = null;
  const addLogs = (incoming: Parameters<typeof appendLogs>[1]) => {
    const logs = appendLogs(getState().logs, incoming, shownTaskId);
    if (logs) set({ logs });
  };

  const scheduledRefresh = createCoalescedTask(timers, REFRESH_DEBOUNCE_MS, () => void refresh());
  const logQueue = createLogQueue(timers, addLogs);
  const context: EventContext = {
    getSnapshot: () => getState().snapshot,
    setSnapshot: (snapshot) => set({ snapshot }),
    applySnapshot,
    queueLog: logQueue.push,
    notifyOnce,
    scheduleRefresh: scheduledRefresh.schedule,
  };
  const connection = createSseConnection({
    api,
    createEventSource,
    timers,
    getConnection: () => getState().connection,
    update: set,
    onEvent: (event) => applyEvent(event, context),
    refresh,
  });

  return {
    getState,
    subscribe: container.subscribe,
    start: connection.start,
    stop: () => {
      connection.stop();
      scheduledRefresh.cancel();
      logQueue.cancel();
    },
    /** Manual refresh (Cmd+R): reconnects right away when the stream is down. */
    refresh: async () => {
      if (connection.isRunning() && getState().connection !== 'live') {
        await connection.reconnectNow();
        return;
      }
      await refresh();
    },
    /** Older output of one request, for its conversation. */
    loadTaskLogs: async (taskId: string) => {
      shownTaskId = taskId;
      try {
        addLogs(await api.getTaskLogs(taskId, 1000));
      } catch (error) {
        console.error('[office] task log history unavailable', error);
      }
    },
    loadAgentLogs: async (agentId: string) => {
      try {
        addLogs(await api.getAgentLogs(agentId, 300));
      } catch (error) {
        console.error('[office] log history unavailable', error);
      }
    },
  };
};
