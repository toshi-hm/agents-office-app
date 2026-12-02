import type { ApprovalRequest } from '@agents-office-app/domain';

export const getPendingApprovals = (
  approvals: readonly ApprovalRequest[],
  agentId?: string,
): readonly ApprovalRequest[] =>
  approvals
    .filter(
      (approval) =>
        approval.status === 'pending' && (agentId === undefined || approval.agentId === agentId),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
