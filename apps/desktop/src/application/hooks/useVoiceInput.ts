import { useEffect, useRef, useState } from 'react';
import { startRecording } from '../../infrastructure/audio/start-recording.ts';
import type { Recording } from '../../infrastructure/audio/start-recording.ts';

/** The backend accepts recordings of this length; see maxRequestBodySize. */
const MAX_RECORDING_MS = 120_000;
/** How often the words are read again while someone speaks. */
const LIVE_MS = 1000;

export type VoiceState = 'idle' | 'starting' | 'recording' | 'transcribing';

/**
 * Records on the first toggle and ends on the second. While recording, the words heard so far are
 * handed over every second or so; at the end the whole recording is read once more, and that
 * reading replaces them.
 */
export const useVoiceInput = ({
  transcribe,
  onText,
  onActive,
  onError,
}: {
  transcribe: (wav: Blob, signal?: AbortSignal) => Promise<string>;
  onText: (text: string, previous: string) => void;
  onActive?: ((active: boolean) => void) | undefined;
  onError: (error: unknown) => void;
}) => {
  const [state, setState] = useState<VoiceState>('idle');
  const recording = useRef<Recording | null>(null);
  const limit = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Ends the live reading still going, which would hold up the final one on the one engine. */
  const liveReading = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  /** The words this recording has put in the form, which the next reading replaces. */
  const shown = useRef('');
  /** Removes the words of a recording that is thrown away. */
  const takeBack = useRef<(() => void) | null>(null);
  const show = (text: string) => {
    onText(text, shown.current);
    shown.current = text;
    takeBack.current = () => onText('', text);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(limit.current);
      liveReading.current?.abort();
      // A recording thrown away takes the words it showed back out of the form.
      if (recording.current) takeBack.current?.();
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
    takeBack.current = null;
    clearTimeout(limit.current);
    liveReading.current?.abort();
    setState('transcribing');
    try {
      const wav = await current.stop();
      if (!mounted.current) return;
      const text = wav && (await transcribe(wav));
      if (!mounted.current) return;
      // Final: it is not taken back, even if the form's next recording is thrown away.
      onText(text || '', shown.current);
      if (!text) onError('音声を聞き取れませんでした');
    } catch (error) {
      if (mounted.current) onError(error);
    } finally {
      if (mounted.current) setState('idle');
    }
  };

  const listen = async (current: Recording) => {
    const live = () => recording.current === current && mounted.current;
    while (live()) {
      const began = Date.now();
      const wav = current.peek();
      // A failed reading is skipped; the final one reports what went wrong.
      const reading = new AbortController();
      liveReading.current = reading;
      const text = wav ? await transcribe(wav, reading.signal).catch(() => '') : '';
      if (text && live()) show(text);
      await new Promise((resolve) => setTimeout(resolve, began + LIVE_MS - Date.now()));
    }
  };

  const start = async () => {
    setState('starting');
    try {
      const started = await startRecording();
      if (!mounted.current) return started.cancel();
      recording.current = started;
      shown.current = '';
      takeBack.current = null;
      void listen(started);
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
