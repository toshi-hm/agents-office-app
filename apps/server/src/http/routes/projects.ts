import type { CreateProjectInput, UpdateProjectInput } from '@agents-office-app/domain';
import { OfficeError } from '../../db/error.ts';
import { readJsonBody } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

type Services = Pick<RouteServices, 'db' | 'changed' | 'requireOpen'>;

const projectFields = {
  name: (value: unknown) =>
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 100 &&
    !value.includes('\0'),
  directories: (value: unknown) =>
    Array.isArray(value) &&
    value.length <= 20 &&
    value.every((path) => typeof path === 'string' && path.length <= 1024 && !path.includes('\0')),
  useWorktree: (value: unknown) => typeof value === 'boolean',
};

export const createProject = async (
  request: Request,
  json: JsonResponse,
  { db, changed, requireOpen }: Services,
) => {
  const input = await readJsonBody<CreateProjectInput>(request, projectFields, ['name']);
  requireOpen();
  const project = await db.createProject(input);
  changed();
  return json({ project }, 201);
};

export const updateProject = async (
  id: string,
  request: Request,
  json: JsonResponse,
  { db, changed, requireOpen }: Services,
) => {
  const input = await readJsonBody<UpdateProjectInput>(request, projectFields);
  if (!Object.keys(input).length) throw new OfficeError(400, 'Nothing to change');
  requireOpen();
  const project = await db.updateProject(id, input);
  changed();
  return json({ project });
};

export const deleteProject = (id: string, json: JsonResponse, { db, changed }: Services) => {
  db.deleteProject(id);
  changed();
  return json({ ok: true });
};
