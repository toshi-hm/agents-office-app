import { existsSync } from 'node:fs';
import { OfficeError } from '../../db/error.ts';
import { isInsideWorktreeRoot } from '../../projects/git.ts';
import type { JsonResponse, RouteServices } from './types.ts';

export const retryTask = (
  id: string,
  json: JsonResponse,
  { db, runner }: Pick<RouteServices, 'db' | 'runner'>,
) => {
  const {
    title,
    prompt,
    kind,
    agentId,
    provider,
    model,
    effort,
    workspacePath,
    status,
    parentTaskId,
    projectId,
  } = db.requireTask(id);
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
  const scope = db.getTaskScope(id);
  const trees = db.getWorktrees(id);
  if (trees.some((tree) => tree.resolved === 'discard' || !existsSync(tree.target))) {
    throw new OfficeError(
      409,
      'この依頼の worktree は削除されています。新しく依頼を作り直してください',
    );
  }
  const missing = [workspacePath, ...scope.directories].find((path) => path && !existsSync(path));
  if (missing) {
    throw new OfficeError(
      409,
      isInsideWorktreeRoot(missing)
        ? 'この依頼の worktree は削除されています。新しく依頼を作り直してください'
        : '作業フォルダが見つからないため、もう一度依頼できません: ' + missing,
    );
  }
  const [task] = runner.enqueue(
    [
      // The same folders again, worktrees included, so the retry continues the earlier work.
      {
        title,
        prompt,
        kind,
        agentId,
        // The CLI, model and effort chosen for this request, not the agent's current defaults.
        provider,
        model,
        effort,
        workspacePath,
        projectId,
        ...scope,
      },
    ],
    ([created]) => {
      if (trees.some((tree) => db.worktreesInUse(tree.target, created!.id))) {
        throw new OfficeError(409, '別の依頼が作業ツリーを使用中です');
      }
      db.transferRelay(id, created!.id);
      if (!trees.length) return;
      const mergedTargets = trees
        .filter((tree) => tree.resolved === 'merge')
        .map((tree) => tree.target);
      const copied = trees.map((tree) => {
        if (tree.resolved !== 'merge') return tree;
        const copy = { ...tree };
        delete copy.resolved;
        return copy;
      });
      db.saveWorktrees(created!.id, copied);
      if (mergedTargets.length) db.reopenMergedWorktrees(mergedTargets);
    },
  );
  return json({ task }, 201);
};
