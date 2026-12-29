import type { OpenWorktreeApp } from '@agents-office-app/domain';
import { OfficeError } from '../../db/error.ts';
import {
  bulkCleanupMergedWorktrees,
  createProjectWorktreePr,
  deleteProjectWorktree,
  listProjectWorktrees,
  openProjectWorktree,
} from '../../projects/worktrees.ts';
import { oneOf, readJsonBody, text } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

type Services = Pick<RouteServices, 'db' | 'changed' | 'requireOpen'>;

type WorktreeCommand = {
  action: 'open' | 'pr' | 'cleanup';
  target?: string;
  app?: OpenWorktreeApp;
  title?: string;
  body?: string;
  draft?: boolean;
  olderThanDays?: number;
};

const nonEmptyPath = (value: unknown) =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= 1024 &&
  !value.includes('\0');

export const projectWorktrees = async (
  projectId: string,
  request: Request,
  url: URL,
  json: JsonResponse,
  { db, changed, requireOpen }: Services,
) => {
  requireOpen();
  const project = db.requireProject(projectId);
  const tasks = db.listTasksForWorktrees();

  // The request's change card reads this once the folder is gone. A merged worktree may have been
  // reopened by a follow-up that changed nothing, so its merge has to be recorded again.
  const onRemoved = (target: string, mergedCommit: string | null) => {
    if (mergedCommit) db.markWorktreeMerged(target, mergedCommit);
    else db.markWorktreeDiscarded(target);
    changed();
  };

  if (request.method === 'GET') {
    const worktrees = await listProjectWorktrees(project, tasks, db.worktreesInUse);
    return json({ worktrees });
  }

  if (request.method === 'DELETE') {
    const fromQuery = url.searchParams.get('target');
    const target = fromQuery
      ? fromQuery
      : (await readJsonBody<{ target: string }>(request, { target: nonEmptyPath }, ['target']))
          .target;
    if (!nonEmptyPath(target)) throw new OfficeError(400, '対象のパスが正しくありません');
    // `force=1` is sent once the person has been told what the deletion loses (#100).
    const force = url.searchParams.get('force') === '1';
    await deleteProjectWorktree(project, target, tasks, db.worktreesInUse, onRemoved, force);
    return json({ ok: true });
  }

  if (request.method === 'POST') {
    const command = await readJsonBody<WorktreeCommand>(
      request,
      {
        action: oneOf('open', 'pr', 'cleanup'),
        target: nonEmptyPath,
        app: oneOf('finder', 'editor'),
        title: (value: unknown) => text(value) && (value as string).length <= 200,
        body: (value: unknown) => text(value) && (value as string).length <= 20_000,
        draft: (value: unknown) => typeof value === 'boolean',
        olderThanDays: (value: unknown) =>
          typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3650,
      },
      ['action'],
    );
    if (command.action === 'cleanup') {
      return json(
        await bulkCleanupMergedWorktrees(
          project,
          tasks,
          db.worktreesInUse,
          command.olderThanDays ?? 7,
          onRemoved,
        ),
      );
    }
    if (!command.target) throw new OfficeError(400, '対象のパスが正しくありません');
    const target = command.target;
    if (command.action === 'open') {
      if (!command.app) throw new OfficeError(400, '開くアプリを指定してください');
      await openProjectWorktree(project, target, command.app, tasks, db.worktreesInUse);
      return json({ ok: true });
    }
    const result = await createProjectWorktreePr(
      project,
      {
        target,
        ...(command.title !== undefined ? { title: command.title } : {}),
        ...(command.body !== undefined ? { body: command.body } : {}),
        ...(command.draft !== undefined ? { draft: command.draft } : {}),
      },
      tasks,
      db.worktreesInUse,
    );
    return json(result);
  }

  throw new OfficeError(404, '接続先が見つかりません');
};
