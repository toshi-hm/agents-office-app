import type { ChangeAction, ChangeSummary } from '@agents-office-app/domain';
import { OfficeError } from '../../db/error.ts';
import { canonicalPath } from '../../db/tasks.ts';
import { reviewChanges } from '../../projects/changes.ts';
import { oneOf, readJsonBody, text } from '../parse-body.ts';
import type { RouteServices } from './types.ts';

const busy = new Set<string>();

const lockKey = (target: string): string => canonicalPath(target);

export const isWorktreeBusy = (target: string): boolean => busy.has(lockKey(target));

export const withWorktreeLock = async <T>(target: string, work: () => Promise<T>): Promise<T> => {
  const key = lockKey(target);
  if (busy.has(key)) throw new OfficeError(409, '変更の処理中です');
  busy.add(key);
  try {
    return await work();
  } finally {
    busy.delete(key);
  }
};

export const checkReviewIdle = (id: string, db: RouteServices['db']) => {
  if (db.getWorktrees(id).some((tree) => isWorktreeBusy(tree.target))) {
    throw new OfficeError(409, '変更の処理中です');
  }
};

export const taskChanges = async (
  id: string,
  request: Request,
  { db, requireOpen }: Pick<RouteServices, 'db' | 'requireOpen'>,
) => {
  const command =
    request.method === 'POST'
      ? await readJsonBody<ChangeAction>(
          request,
          {
            action: oneOf('merge', 'discard', 'open', 'diff', 'preview', 'cleanup'),
            branch: text,
            version: text,
            file: text,
            discardIgnored: (value) => typeof value === 'boolean',
          },
          ['action', 'branch', 'version'],
        )
      : null;
  requireOpen();
  const task = db.requireTask(id);
  if (task.status !== 'succeeded') throw new OfficeError(409, '完了した依頼だけ操作できます');
  const trees = db.getWorktrees(id);
  if (!command)
    return Promise.all(
      trees.map((tree) =>
        // One repository that cannot be read must not hide the others of the same request.
        reviewChanges(tree, undefined, { inUse: db.worktreesInUse(tree.target) }).catch(
          (error: unknown): ChangeSummary => {
            if (!(error instanceof OfficeError)) console.error('[changes]', error);
            return {
              branch: tree.branch,
              original: tree.original,
              version: '',
              files: [],
              additions: 0,
              deletions: 0,
              error: error instanceof OfficeError ? error.message : '変更を読み込めませんでした',
            };
          },
        ),
      ),
    );
  checkReviewIdle(id, db);
  const tree = trees.find((item) => item.branch === command.branch);
  if (!tree) throw new OfficeError(404, '作業ツリーが見つかりません');
  if (db.worktreesInUse(tree.target))
    throw new OfficeError(409, '別の依頼が作業ツリーを使用中です');
  return withWorktreeLock(tree.target, async () => {
    const current = db.getWorktrees(id).find((item) => item.branch === command.branch);
    if (!current) throw new OfficeError(404, '作業ツリーが見つかりません');
    if (db.worktreesInUse(current.target))
      throw new OfficeError(409, '別の依頼が作業ツリーを使用中です');
    const result = await reviewChanges(current, command, {
      inUse: db.worktreesInUse(current.target),
      autoDelete: db.getSettings().autoDeleteMergedWorktree,
    });
    if (result.resolved === 'merge') {
      db.markWorktreeMerged(current.target, current.mergedCommit!);
    } else if (result.resolved === 'discard') {
      db.markWorktreeDiscarded(current.target);
    }
    return [result];
  });
};
