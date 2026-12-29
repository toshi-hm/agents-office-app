import type { CreateTaskInput } from '@agents-office-app/domain';
import { attachmentsInWorktrees } from '../../projects/attachments.ts';
import { checkoutWorktrees, inspectDirectory } from '../../projects/git.ts';
import { readJsonBody, taskFields } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

/**
 * The project's folders become the request's: the first is its workspace, the rest are added.
 * With worktrees on, each git folder is swapped for a fresh worktree of its repository. What the
 * request may touch is fixed here, so later edits to the project leave it alone.
 */
export const withProject = async (input: CreateTaskInput, db: RouteServices['db']) => {
  if (!input.projectId) return { input, worktrees: [], undo: async () => {} };
  // Checked first so that no worktree is made for a request that cannot be queued.
  db.requireAgent(input.agentId);
  const project = db.requireProject(input.projectId);
  // Looked at again: a folder may have become a repository since the project was saved.
  // One that is gone is refused, worktrees or not, rather than queued to fail.
  const directories = await Promise.all(
    project.directories.map(({ path }) => inspectDirectory(path)),
  );
  const paths = project.useWorktree
    ? directories.flatMap(({ path, git }) => (git ? [path] : []))
    : [];
  const checkout = paths.length
    ? await checkoutWorktrees(paths)
    : { directories: [], worktrees: [], undo: async () => {} };
  const swapped = new Map(paths.map((path, index) => [path, checkout.directories[index]!]));
  const [workspacePath, ...rest] = project.directories.map(({ path }) => swapped.get(path) ?? path);
  // Only unchanged attachments present in the worktree are redirected there (#101, #142).
  const prompt = await attachmentsInWorktrees(input.prompt, checkout.worktrees);
  return {
    input: workspacePath
      ? { ...input, prompt, workspacePath, directories: rest }
      : { ...input, prompt, anywhere: true },
    worktrees: checkout.worktrees,
    undo: checkout.undo,
  };
};

export const createTask = async (
  request: Request,
  json: JsonResponse,
  { db, runner, requireOpen }: Pick<RouteServices, 'db' | 'runner' | 'requireOpen'>,
  disableIdleTimeout: () => void,
  prepare: typeof withProject = withProject,
) => {
  const body = await readJsonBody<CreateTaskInput>(request, taskFields, [
    'title',
    'prompt',
    'agentId',
  ]);
  requireOpen();
  // Making worktrees can take up to two minutes; Bun would otherwise close the idle connection,
  // the client would see an error while the task is still queued, and a retry would queue it twice.
  if (body.projectId) disableIdleTimeout();
  const { input, undo, worktrees } = await prepare(body, db);
  try {
    // The server may have begun closing during the checkout; the worktrees are removed again then.
    requireOpen();
    const [task] = runner.enqueue([input], ([created]) => {
      if (worktrees?.length) db.saveWorktrees(created!.id, worktrees);
    });
    return json({ task }, 201);
  } catch (error) {
    await undo();
    throw error;
  }
};
