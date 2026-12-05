export { CONNECTION_LABELS } from './connection.ts';
export type { ConnectionState } from './connection.ts';
export { EVENT_TYPES, applyEvent, parseSseEvent } from './office-events.ts';
export type { EventContext } from './office-events.ts';
export { LOG_BUFFER_LIMIT, mergeLogs } from './office-logs.ts';
export { approvalNotification, createNotifier, taskNotification } from './office-notifications.ts';
export type { OfficeNotification } from './office-notifications.ts';
export { INITIAL_OFFICE_STATE, appendLogs, upsert } from './office-state.ts';
export type { OfficeState } from './office-state.ts';
export { countByActivity, formatSlotMeter, getTraySummary } from './office-summary.ts';
export type { ActivityCounts } from './office-summary.ts';
export { SILENCE_TIMEOUT_MS, connectionAfterFailure, reconnectDelay } from './reconnect-policy.ts';
export {
  TRAY_MAX_ACTIVE_TASKS,
  areTrayStatesEqual,
  buildTrayState,
  serializeTrayState,
} from './tray-state.ts';
export type { TrayAgentItem, TrayState, TraySummary, TrayTaskItem } from './tray-state.ts';
export { describeExternalLocation } from './external-location.ts';
