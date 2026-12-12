import { useState } from 'react';
import type { FormEvent } from 'react';
import { Send } from 'lucide-react';
import type { Agent } from '@agents-office-app/domain';
import { isSubmitKey } from '../../domain/shell/shortcuts.ts';
import { replaceSpeech } from '../../domain/task/append-speech.ts';
import type { VoiceSlot } from './voice-slot.ts';

/** One text box that hands the agent a task with its default settings. */
export const QuickTaskForm = ({
  agent,
  busy,
  onAssign,
  onOpenTaskModal,
  voice,
  title = 'かんたん依頼',
}: {
  agent: Agent;
  busy: boolean;
  onAssign: (agentId: string, prompt: string) => Promise<boolean>;
  onOpenTaskModal: (agentId: string) => void;
  voice: VoiceSlot;
  title?: string;
}) => {
  const [prompt, setPrompt] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!prompt.trim() || busy || speaking) return;
    if (await onAssign(agent.id, prompt)) setPrompt('');
  };
  return (
    <form className="card quick-assign" onSubmit={(event) => void submit(event)}>
      <h3 className="section-title">{title}</h3>
      <textarea
        value={prompt}
        rows={3}
        placeholder={`${agent.displayName}にお願いしたいこと…`}
        aria-label={`${agent.displayName}への依頼内容`}
        onChange={(event) => setPrompt(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (!isSubmitKey(event.nativeEvent)) return;
          event.preventDefault();
          void submit();
        }}
      />
      <div className="button-row button-row--between">
        <button type="button" className="link" onClick={() => onOpenTaskModal(agent.id)}>
          詳しく指定する
        </button>
        <div className="button-row">
          {voice(
            (text, previous) => setPrompt((current) => replaceSpeech(current, previous, text)),
            setSpeaking,
          )}
          <button
            type="submit"
            className="button button--primary"
            disabled={!prompt.trim() || busy || speaking}
          >
            <Send size={13} aria-hidden="true" />
            依頼する
            <kbd>⌘↵</kbd>
          </button>
        </div>
      </div>
    </form>
  );
};
