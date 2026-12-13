import type { CreateTaskInput } from '@agents-office-app/domain';
import { checkoutWorktrees } from '../../projects/git.ts';
import { readJsonBody, taskFields } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

/**
 * The project's folders become the request's: the first is its workspace, the rest are added.
 * With worktrees on, each git folder is swapped for a fresh worktree of its repository. What the
 * request may touch is fixed here, so later edits to the project leave it alone.
 */
const withProject = (input: CreateTaskInput, db: RouteServices['db']) => {
  if (!input.projectId) return { input, undo: () => {} };
  // Checked first so that no worktree is made for a request that cannot be queued.
  db.requireAgent(input.agentId);
  const project = db.requireProject(input.projectId);
  const paths = project.useWorktree
    ? project.directories.filter(({ git }) => git).map(({ path }) => path)
    : [];
  const checkout = paths.length ? checkoutWorktrees(paths) : { directories: [], undo: () => {} };
  const swapped = new Map(paths.map((path, index) => [path, checkout.directories[index]!]));
  const [workspacePath, ...rest] = project.directories.map(({ path }) => swapped.get(path) ?? path);
  return {
    input: workspacePath
      ? { ...input, workspacePath, directories: rest }
      : { ...input, anywhere: true },
    undo: checkout.undo,
  };
};

export const createTask = async (
  request: Request,
  json: JsonResponse,
  { db, runner, requireOpen }: Pick<RouteServices, 'db' | 'runner' | 'requireOpen'>,
) => {
  const body = await readJsonBody<CreateTaskInput>(request, taskFields, [
    'title',
    'prompt',
    'agentId',
  ]);
  requireOpen();
  const { input, undo } = withProject(body, db);
  try {
    const [task] = runner.enqueue([input]);
    return json({ task }, 201);
  } catch (error) {
    undo();
    throw error;
  }
};
