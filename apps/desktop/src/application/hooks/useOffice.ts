import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { OfficeNotification } from '../../domain/office/office-notifications.ts';
import type { TauriBridge } from '../../domain/ports/desktop-bridge.ts';
import { createApiClient } from '../../infrastructure/api/http-client.ts';
import { createOfficeStore } from '../store/create-office-store.ts';

/** One API client and live store for the lifetime of the window. */
export const useOffice = (
  bridge: TauriBridge,
  onNotify: (notification: OfficeNotification) => void,
) => {
  const notify = useRef(onNotify);
  notify.current = onNotify;
  const [{ api, store }] = useState(() => {
    const client = createApiClient(() => bridge.getBackendConfig());
    return {
      api: client,
      store: createOfficeStore({
        api: client,
        onNotify: (notification) => notify.current(notification),
      }),
    };
  });
  useEffect(() => {
    store.start();
    return () => store.stop();
  }, [store]);
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  return { api, store, state };
};
