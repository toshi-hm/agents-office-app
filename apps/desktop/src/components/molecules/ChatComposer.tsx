import { useState } from 'react';
import { SendHorizontal } from 'lucide-react';
import type { Task } from '@agents-office-app/domain';
import type { OfficeActions } from '../actions.ts';

/** The reply box under a conversation. Enter adds a line (safe with Japanese input); ⌘Enter sends. */
export const ChatComposer = ({ task, actions }: { task: Task; actions: OfficeActions }) => {
  const [prompt, setPrompt] = useState('');
  const busy = actions.isBusy(`instruct:${task.id}`);
  const send = async () => {
    if (!busy && prompt.trim() && (await actions.instructTask(task.id, prompt))) setPrompt('');
  };
  return (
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
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <button
        type="submit"
        className="button button--primary chat-composer__send"
        aria-label="送信"
        disabled={busy || !prompt.trim()}
      >
        <SendHorizontal size={15} aria-hidden="true" />
      </button>
    </form>
  );
};
