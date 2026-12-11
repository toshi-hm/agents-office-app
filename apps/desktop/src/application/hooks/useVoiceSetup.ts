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
  const actions = useRef(0);
  const installing = status?.state === 'installing';

  useEffect(() => {
    if (!connected) return;
    const load = () => {
      const asked = actions.current;
      void api.getVoice().then(
        // An answer from before the user's last action is out of date.
        (current) => asked === actions.current && setStatus(current),
        () => undefined,
      );
    };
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

  const act = useCallback(
    (action: () => Promise<VoiceStatus>) => {
      actions.current += 1;
      void action().then(setStatus, onError);
    },
    [onError],
  );
  const install = useCallback(() => act(api.installVoice), [act, api]);
  const cancel = useCallback(() => act(api.cancelVoiceInstall), [act, api]);
  return { status, install, cancel };
};
