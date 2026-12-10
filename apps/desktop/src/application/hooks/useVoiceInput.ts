import { useEffect, useRef, useState } from 'react';
import { startRecording } from '../../infrastructure/audio/start-recording.ts';
import type { Recording } from '../../infrastructure/audio/start-recording.ts';

/** The backend accepts recordings of this length; see maxRequestBodySize. */
const MAX_RECORDING_MS = 120_000;

export type VoiceState = 'idle' | 'starting' | 'recording' | 'transcribing';

/** Records on the first toggle and hands over the words on the second. */
export const useVoiceInput = ({
  transcribe,
  onText,
  onActive,
  onError,
}: {
  transcribe: (wav: Blob) => Promise<string>;
  onText: (text: string) => void;
  onActive?: ((active: boolean) => void) | undefined;
  onError: (error: unknown) => void;
}) => {
  const [state, setState] = useState<VoiceState>('idle');
  const recording = useRef<Recording | null>(null);
  const limit = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(limit.current);
      recording.current?.cancel();
      recording.current = null;
    };
  }, []);

  const active = state !== 'idle';
  useEffect(() => {
    if (!active) return;
    onActive?.(true);
    return () => onActive?.(false);
  }, [active, onActive]);

  const finish = async () => {
    const current = recording.current;
    if (!current) return;
    recording.current = null;
    clearTimeout(limit.current);
    setState('transcribing');
    try {
      const wav = await current.stop();
      if (!mounted.current) return;
      const text = wav && (await transcribe(wav));
      if (!mounted.current) return;
      if (text) onText(text);
      else onError('音声を聞き取れませんでした');
    } catch (error) {
      if (mounted.current) onError(error);
    } finally {
      if (mounted.current) setState('idle');
    }
  };

  const start = async () => {
    setState('starting');
    try {
      const started = await startRecording();
      if (!mounted.current) return started.cancel();
      recording.current = started;
      limit.current = setTimeout(() => void finish(), MAX_RECORDING_MS);
      setState('recording');
    } catch (error) {
      if (!mounted.current) return;
      setState('idle');
      onError(error);
    }
  };

  const toggle = () => {
    if (state === 'idle') void start();
    else if (state === 'recording') void finish();
  };
  return { state, toggle };
};
