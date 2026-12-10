import { createContext, useContext } from 'react';
import { LoaderCircle, Mic, Square } from 'lucide-react';
import { useVoiceInput } from '../../application/hooks/useVoiceInput.ts';
import type { VoiceState } from '../../application/hooks/useVoiceInput.ts';
import { IconButton } from '../atoms/IconButton.tsx';
import type { VoiceSlot } from '../molecules/voice-slot.ts';

type Voice = Readonly<{
  transcribe: (wav: Blob) => Promise<string>;
  onError: (error: unknown) => void;
  /** A new number drops whatever is being recorded. */
  session: number;
}>;

/** Set once by the page, so every form that takes instructions can be spoken to. */
export const VoiceContext = createContext<Voice | null>(null);

const FACES: Readonly<Record<VoiceState, { label: string; Icon: typeof Mic }>> = {
  idle: { label: '音声で入力', Icon: Mic },
  starting: { label: 'マイクを準備中…', Icon: LoaderCircle },
  recording: { label: '録音を終えて文字にする', Icon: Square },
  transcribing: { label: '文字に変換中…', Icon: LoaderCircle },
};

type VoiceButtonProps = { onText: Parameters<VoiceSlot>[0]; onActive: Parameters<VoiceSlot>[1] };

const ActiveVoiceButton = ({ voice, ...form }: VoiceButtonProps & { voice: Voice }) => {
  const { state, toggle } = useVoiceInput({ ...voice, ...form });
  const { label, Icon } = FACES[state];
  return (
    <IconButton
      aria-label={label}
      title={label}
      aria-pressed={state === 'recording'}
      aria-busy={state === 'starting' || state === 'transcribing'}
      onClick={toggle}
    >
      <Icon size={15} aria-hidden="true" />
    </IconButton>
  );
};

const VoiceButton = (form: VoiceButtonProps) => {
  const voice = useContext(VoiceContext);
  return voice && <ActiveVoiceButton key={voice.session} {...form} voice={voice} />;
};

export const renderVoice: VoiceSlot = (onText, onActive) => (
  <VoiceButton onText={onText} onActive={onActive} />
);
