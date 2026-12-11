import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceStatus } from '@agents-office-app/domain';
import type { OfficeRepository } from '../../domain/ports/office-repository.ts';

const POLL_MS = 1000;

/** Follows whether speech recognition is on this Mac, and downloads it on request. */
export const useVoiceSetup = (
  api: OfficeRepository,
  connected: boolean,
  onReady: () => void,
  onError: (error: unknown) => void,
) => {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const installing = status?.state === 'installing';

  useEffect(() => {
    if (!connected) return;
    const load = () => void api.getVoice().then(setStatus, () => undefined);
    load();
    if (!installing) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [api, connected, installing]);

  const state = status?.state;
  const previous = useRef(state);
  useEffect(() => {
    if (previous.current === 'installing' && state === 'ready') onReady();
    previous.current = state;
  }, [state, onReady]);

  const install = useCallback(
    () => void api.installVoice().then(setStatus, onError),
    [api, onError],
  );
  const cancel = useCallback(
    () => void api.cancelVoiceInstall().then(setStatus, onError),
    [api, onError],
  );
  return { status, install, cancel };
};
