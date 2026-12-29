import { useCallback } from 'react';
import type { OfficeNotification } from '../../domain/office/office-notifications.ts';
import type { TauriBridge } from '../../domain/ports/desktop-bridge.ts';
import type { PushToast } from '../../domain/shell/toast.ts';

/** Shows an office notification both in the window and through the operating system. */
export const useNotifications = (bridge: TauriBridge, push: PushToast) =>
  useCallback(
    (notification: OfficeNotification) => {
      push({
        tone: notification.kind === 'task' ? 'info' : 'warning',
        title: notification.title,
        body: notification.body,
        agentId: notification.agentId,
        taskId: notification.taskId,
      });
      bridge
        .sendNativeNotification(notification.title, notification.body)
        .catch((error: unknown) => console.error('[notification]', error));
    },
    [bridge, push],
  );
