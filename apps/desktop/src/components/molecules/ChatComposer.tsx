import { useState } from 'react';
import { SendHorizontal } from 'lucide-react';
import { replaceSpeech } from '../../domain/task/append-speech.ts';
import { appendAttachments } from '../../domain/task/attachments.ts';
import type { AttachmentSlot } from './attachment-slot.ts';
import type { VoiceSlot } from './voice-slot.ts';

/** The reply box under a conversation. Enter adds a line (safe with Japanese input); ⌘Enter sends. */
export const ChatComposer = ({
  busy,
  onSend,
  voice,
  attachments,
  workspacePath = '',
}: {
  busy: boolean;
  onSend: (prompt: string) => Promise<boolean>;
  voice: VoiceSlot;
  /** The attach button; none where the form takes no files. */
  attachments?: AttachmentSlot;
  /** Where the request runs, to warn about attached files outside it. */
  workspacePath?: string;
}) => {
  const [prompt, setPrompt] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [attached, setAttached] = useState<readonly string[]>([]);
  const send = async () => {
    if (busy || speaking || !prompt.trim()) return;
    if (await onSend(appendAttachments(prompt, attached))) {
      setPrompt('');
      setAttached([]);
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
          maxLength={4000}
          value={prompt}
          aria-label="追加指示"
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
          disabled={busy || speaking || !prompt.trim()}
        >
          <SendHorizontal size={15} aria-hidden="true" />
        </button>
      </form>
      {attachments?.(attached, setAttached, [workspacePath])}
    </div>
  );
};
