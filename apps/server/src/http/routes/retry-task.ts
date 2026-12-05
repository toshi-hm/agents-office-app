import { OfficeError } from '../../db/error.ts';
import type { JsonResponse, RouteServices } from './types.ts';

export const retryTask = (
  id: string,
  json: JsonResponse,
  { db, runner }: Pick<RouteServices, 'db' | 'runner'>,
) => {
  const { title, prompt, kind, agentId, workspacePath, status, parentTaskId } = db.requireTask(id);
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
  const [task] = runner.enqueue([{ title, prompt, kind, agentId, workspacePath }]);
  return json({ task }, 201);
};
