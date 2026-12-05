import type { CreateAgentInput } from '@agents-office-app/domain';
import { createAgentWithProfile } from '../../runner/orchestration/office-actions.ts';
import { agentFields, readJsonBody } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

export const createAgent = async (
  request: Request,
  json: JsonResponse,
  {
    db,
    changed,
    requireOpen,
    profiles,
  }: Pick<RouteServices, 'db' | 'changed' | 'requireOpen' | 'profiles'>,
) => {
  const input = await readJsonBody<CreateAgentInput>(request, agentFields, [
    'displayName',
    'role',
    'provider',
  ]);
  requireOpen();
  const agent = createAgentWithProfile(db, profiles, input);
  changed();
  return json({ agent }, 201);
};
