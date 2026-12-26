import { useEffect, useEffectEvent, useState } from 'react';
import { INSTRUCTION_PROMPT_LIMIT } from '@agents-office-app/domain';
import { SendHorizontal } from 'lucide-react';
import { replaceSpeech } from '../../domain/task/append-speech.ts';
import { appendAttachments, promptLengthWithAttachments } from '../../domain/task/attachments.ts';
import { PromptLengthHint } from '../atoms/PromptLengthHint.tsx';
import type { AttachmentSlot } from './attachment-slot.ts';
import type { VoiceSlot } from './voice-slot.ts';

/** The reply box under a conversation. Enter adds a line (safe with Japanese input); ⌘Enter sends. */
export const ChatComposer = ({
  busy,
  onSend,
  onDraft,
  voice,
  attachments,
  workspacePath = '',
  initialPrompt = '',
  initialAttachments = [],
}: {
  busy: boolean;
  onSend: (prompt: string) => Promise<boolean>;
  /** Told when something unsent is in the box, so the view does not move to another request. */
  onDraft?: (() => void) | undefined;
  voice: VoiceSlot;
  /** The attach button; none where the form takes no files. */
  attachments?: AttachmentSlot;
  /** Where the request runs, to warn about attached files outside it. */
  workspacePath?: string;
  /** For tests; starts empty in the app. */
  initialPrompt?: string;
  /** For tests; starts empty in the app. */
  initialAttachments?: readonly string[];
}) => {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [speaking, setSpeaking] = useState(false);
  const [attached, setAttached] = useState<readonly string[]>(initialAttachments);
  const [attaching, setAttaching] = useState(false);
  const drafting = prompt !== '' || attached.length > 0 || speaking || attaching;
  const reportDraft = useEffectEvent(() => onDraft?.());
  useEffect(() => {
    if (drafting) reportDraft();
  }, [drafting]);
  const totalLength = promptLengthWithAttachments(prompt, attached);
  const overLimit = totalLength > INSTRUCTION_PROMPT_LIMIT;
  const send = async () => {
    if (busy || speaking || attaching || !prompt.trim() || overLimit) return;
    if (await onSend(appendAttachments(prompt, attached))) {
      // Only what was sent: anything added meanwhile is for the next instruction.
      setPrompt((current) => (current === prompt ? '' : current));
      setAttached((current) => (current === attached ? [] : current));
    }
  };
  return (
    <div className="chat-composer-box">
      <form
        className="chat-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          rows={2}
          value={prompt}
          aria-label="追加指示"
          aria-invalid={overLimit || undefined}
          placeholder="追加の指示を送る（⌘Enter で送信）"
          onChange={(event) => setPrompt(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              (event.metaKey || event.ctrlKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void send();
            }
          }}
        />
        {voice(
          (text, previous) => setPrompt((current) => replaceSpeech(current, previous, text)),
          setSpeaking,
        )}
        <button
          type="submit"
          className="button button--primary chat-composer__send"
          aria-label="送信"
          disabled={busy || speaking || attaching || !prompt.trim() || overLimit}
        >
          <SendHorizontal size={15} aria-hidden="true" />
        </button>
      </form>
      {attachments?.(attached, setAttached, [workspacePath], setAttaching)}
      <PromptLengthHint
        length={totalLength}
        limit={INSTRUCTION_PROMPT_LIMIT}
        hasAttachments={attached.length > 0}
      />
    </div>
  );
};
