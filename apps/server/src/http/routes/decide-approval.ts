import { MAX_DELEGATIONS } from '@agents-office-app/domain';
import type { DecideApprovalInput } from '@agents-office-app/domain';
import { OfficeError } from '../../db/error.ts';
import { nonEmpty, oneOf, readJsonBody } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

const isDelegationItem = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return nonEmpty(item.to) && nonEmpty(item.title) && nonEmpty(item.instructions);
};

export const decideApproval = async (
  id: string,
  request: Request,
  json: JsonResponse,
  { runner, requireOpen }: Pick<RouteServices, 'runner' | 'requireOpen'>,
) => {
  const { decision, delegations } = await readJsonBody<DecideApprovalInput>(
    request,
    {
      decision: oneOf('allow', 'deny'),
      delegations: (value) => {
        if (!Array.isArray(value)) return false;
        if (value.length === 0) return '割り当てを1件以上指定してください';
        if (value.length > MAX_DELEGATIONS) {
          return `一度に依頼できるのは${MAX_DELEGATIONS}件までです`;
        }
        return value.every(isDelegationItem);
      },
    },
    ['decision'],
  );
  if (decision === 'deny' && delegations !== undefined) {
    throw new OfficeError(400, 'delegations cannot be sent when denying');
  }
  requireOpen();
  const normalized = delegations?.map(({ to, title, instructions }) => ({
    to: to.trim(),
    title: title.trim(),
    instructions: instructions.trim(),
  }));
  return json({ approval: runner.decide(id, decision, normalized) });
};
