import type { CreateTaskInput } from '@agents-office-app/domain';
import { createWorktree } from '../../projects/git.ts';
import { readJsonBody, taskFields } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

/**
 * The project's folders become the request's: the first is its workspace, the rest are added.
 * With worktrees on, each git folder is swapped for a fresh worktree of its repository.
 */
const withProject = (input: CreateTaskInput, db: RouteServices['db']): CreateTaskInput => {
  if (!input.projectId) return input;
  const project = db.requireProject(input.projectId);
  const label = crypto.randomUUID().slice(0, 8);
  const directories = project.directories.map(({ path, git }) =>
    project.useWorktree && git ? createWorktree(path, label) : path,
  );
  const [workspacePath, ...rest] = directories;
  return workspacePath ? { ...input, workspacePath, directories: rest } : input;
};

export const createTask = async (
  request: Request,
  json: JsonResponse,
  { db, runner, requireOpen }: Pick<RouteServices, 'db' | 'runner' | 'requireOpen'>,
) => {
  const input = await readJsonBody<CreateTaskInput>(request, taskFields, [
    'title',
    'prompt',
    'agentId',
  ]);
  requireOpen();
  const [task] = runner.enqueue([withProject(input, db)]);
  return json({ task }, 201);
};
