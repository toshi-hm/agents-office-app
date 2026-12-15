import { OfficeError } from '../../db/error.ts';
import type { JsonResponse, RouteServices } from './types.ts';

export const retryTask = (
  id: string,
  json: JsonResponse,
  { db, runner }: Pick<RouteServices, 'db' | 'runner'>,
) => {
  const { title, prompt, kind, agentId, workspacePath, status, parentTaskId, projectId } =
    db.requireTask(id);
  if (parentTaskId) throw new OfficeError(409, '社員どうしの依頼はもう一度依頼できません');
  if (status !== 'failed' && status !== 'cancelled') {
    throw new OfficeError(409, '失敗または停止した仕事だけをもう一度依頼できます');
  }
  try {
    db.requireAgent(agentId);
  } catch (error) {
    if (error instanceof OfficeError && error.status === 404) {
      throw new OfficeError(409, '担当の社員が削除されているため、もう一度依頼できません');
    }
    throw error;
  }
  const relay = db.getRelay(id);
  const [task] = runner.enqueue(
    [
      // The same folders again, worktrees included, so the retry continues the earlier work.
      {
        title,
        prompt,
        kind,
        agentId,
        workspacePath,
        projectId,
        ...db.getTaskScope(id),
        relay: relay && !relay.nextTaskId ? relay.steps : [],
      },
    ],
    ([created]) => {
      const trees = db.getWorktrees(id);
      if (trees.length) db.saveWorktrees(created!.id, trees);
    },
  );
  return json({ task }, 201);
};
