import { expect, mock, test } from 'bun:test';
import type { CreateTaskInput, Task } from '@agents-office-app/domain';
import type { RouteServices } from './types.ts';
import { createTask, type withProject } from './create-task.ts';

const json = (value: unknown, status = 200) => Response.json(value, { status });

const request = (body: Partial<CreateTaskInput>) =>
  new Request('http://localhost/api/tasks', {
    method: 'POST',
    body: JSON.stringify({ title: 't', prompt: 'p', agentId: 'agent-demo', ...body }),
  });

const services = (requireOpen: () => void) => {
  const enqueue = mock((inputs: CreateTaskInput[]) =>
    inputs.map((input, index) => ({ ...input, id: `task-${index}` }) as unknown as Task),
  );
  return {
    enqueue,
    services: {
      db: {} as RouteServices['db'],
      runner: { enqueue } as unknown as RouteServices['runner'],
      requireOpen,
    },
  };
};

const prepareWith = (undo: () => Promise<void>, order: string[] = []) =>
  mock(async (input: CreateTaskInput) => {
    order.push('prepare');
    return { input, undo };
  }) as unknown as typeof withProject;

test('a project request keeps the connection open while worktrees are made (#72)', async () => {
  const order: string[] = [];
  const disableIdleTimeout = mock(() => order.push('disableIdleTimeout'));
  const { services: routeServices } = services(() => {});
  const response = await createTask(
    request({ projectId: 'project-1' }),
    json,
    routeServices,
    disableIdleTimeout,
    prepareWith(async () => {}, order),
  );
  expect(response.status).toBe(201);
  expect(order).toEqual(['disableIdleTimeout', 'prepare']);
});

test('a request without a project leaves the idle timeout alone', async () => {
  const disableIdleTimeout = mock(() => {});
  const { services: routeServices } = services(() => {});
  const response = await createTask(
    request({}),
    json,
    routeServices,
    disableIdleTimeout,
    prepareWith(async () => {}),
  );
  expect(response.status).toBe(201);
  expect(disableIdleTimeout).not.toHaveBeenCalled();
});

test('worktrees are removed when the server begins closing during the checkout (#73)', async () => {
  let calls = 0;
  const requireOpen = () => {
    calls += 1;
    if (calls > 1) throw new Error('closing');
  };
  const undo = mock(async () => {});
  const { services: routeServices, enqueue } = services(requireOpen);
  await expect(
    createTask(
      request({ projectId: 'project-1' }),
      json,
      routeServices,
      () => {},
      prepareWith(undo),
    ),
  ).rejects.toThrow('closing');
  expect(undo).toHaveBeenCalledTimes(1);
  expect(enqueue).not.toHaveBeenCalled();
});

test('worktrees are removed when the task cannot be queued', async () => {
  const undo = mock(async () => {});
  const { services: routeServices, enqueue } = services(() => {});
  enqueue.mockImplementation(() => {
    throw new Error('queue full');
  });
  await expect(
    createTask(
      request({ projectId: 'project-1' }),
      json,
      routeServices,
      () => {},
      prepareWith(undo),
    ),
  ).rejects.toThrow('queue full');
  expect(undo).toHaveBeenCalledTimes(1);
});
