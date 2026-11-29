import type { Task } from '@agents-office-app/domain';
import { Markdown } from '../atoms/Markdown.tsx';

export const TaskMessages = ({ task }: { task: Task }) =>
  task.messages?.length ? (
    <ol className="task-messages" aria-label="やり取り">
      {task.messages.map(({ id, kind, text }) => (
        <li key={id}>
          <strong>{kind === 'instruction' ? '追加指示' : '前回の返答'}</strong>
          <Markdown text={text} />
        </li>
      ))}
    </ol>
  ) : null;
