import { tailText } from '../task-title.ts';
import type { Task } from '../types/task.ts';

/** How much of the previous result is passed on; the latest part matters most. */
export const RELAY_RESULT_LIMIT = 20_000;

/** Only a success hands work on, and only once: a failure or a stop ends the relay. */
export const shouldStartRelay = (task: Pick<Task, 'status' | 'relay'>): boolean =>
  task.status === 'succeeded' &&
  Boolean(task.relay?.steps.length) &&
  !task.relay?.nextTaskId &&
  !task.relay?.rejected;

/** The next request: what the user asked of it, followed by the previous result. */
export const composeRelayPrompt = (prompt: string, result: string): string => {
  const passed = tailText(result.trim(), RELAY_RESULT_LIMIT);
  return `${prompt.trim()}\n\n## 前の仕事の結果\n${passed || '（結果の本文はありません）'}`;
};
