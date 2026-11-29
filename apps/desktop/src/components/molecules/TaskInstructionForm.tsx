import { useState } from 'react';
import type { Task } from '@agents-office-app/domain';
import type { OfficeActions } from '../actions.ts';

export const TaskInstructionForm = ({ task, actions }: { task: Task; actions: OfficeActions }) => {
  const [prompt, setPrompt] = useState('');
  const busy = actions.isBusy(`instruct:${task.id}`);
  return (
    <form className="task-instruction" onSubmit={async (event) => {
      event.preventDefault();
      if (!busy && prompt.trim() && await actions.instructTask(task.id, prompt)) setPrompt('');
    }}>
      <label>
        追加指示
        <textarea rows={3} maxLength={4000} value={prompt}
          onChange={(event) => setPrompt(event.currentTarget.value)} />
      </label>
      <button type="submit" className="button" disabled={busy || !prompt.trim()}>送信</button>
    </form>
  );
};
