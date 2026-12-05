import { useEffect, useRef } from 'react';
import type { OfficeSnapshot } from '@agents-office-app/domain';
import type { ConnectionState } from '../../domain/office/connection.ts';
import { buildTrayState, serializeTrayState } from '../../domain/office/tray-state.ts';
import type { TauriBridge } from '../../domain/ports/desktop-bridge.ts';

/** Mirrors live office progress, active tasks, and agent states to the macOS menu bar. */
export const useTraySync = (
  bridge: TauriBridge,
  snapshot: OfficeSnapshot | null,
  connection: ConnectionState,
): void => {
  const trayState = buildTrayState(snapshot, connection);
  const key = serializeTrayState(trayState);
  const lastSentRef = useRef<{ bridge: TauriBridge; key: string } | null>(null);

  useEffect(() => {
    if (lastSentRef.current?.bridge === bridge && lastSentRef.current.key === key) return;
    lastSentRef.current = { bridge, key };
    bridge.updateTrayState(trayState).catch((error: unknown) => {
      if (lastSentRef.current?.bridge === bridge && lastSentRef.current.key === key) {
        lastSentRef.current = null;
      }
      console.error('[tray]', error);
    });
  }, [bridge, key, trayState]);
};
