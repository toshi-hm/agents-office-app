import { MAX_DELEGATIONS, getDelegates } from '@agents-office-app/domain';
import type { Agent, ApprovalRequest, DelegationPlanItem } from '@agents-office-app/domain';

export type EditableDelegationRow = DelegationPlanItem & Readonly<{ key: number }>;

/** Edited rows by approval id. */
export type PlanDrafts = Map<string, readonly EditableDelegationRow[]>;

/** Forgets the edits of approvals that were answered or expired. */
export const dropSettledDrafts = (
  drafts: PlanDrafts,
  approvals: readonly Pick<ApprovalRequest, 'id' | 'status'>[],
): void => {
  const pending = new Set(
    approvals.flatMap(({ id, status }) => (status === 'pending' ? [id] : [])),
  );
  for (const id of drafts.keys()) if (!pending.has(id)) drafts.delete(id);
};

export const createDelegationRows = (
  items: readonly DelegationPlanItem[],
): readonly EditableDelegationRow[] => items.map((item, index) => ({ ...item, key: index }));

export const updateDelegationRow = (
  rows: readonly EditableDelegationRow[],
  key: number,
  patch: Partial<DelegationPlanItem>,
): readonly EditableDelegationRow[] =>
  rows.map((row) => (row.key === key ? { ...row, ...patch } : row));

export const removeDelegationRow = (
  rows: readonly EditableDelegationRow[],
  key: number,
): readonly EditableDelegationRow[] => rows.filter((row) => row.key !== key);

export const isValidDelegationRow = (row: DelegationPlanItem): boolean =>
  row.to.trim().length > 0 && row.title.trim().length > 0 && row.instructions.trim().length > 0;

export const canApproveDelegationRows = (rows: readonly DelegationPlanItem[]): boolean =>
  rows.length > 0 && rows.length <= MAX_DELEGATIONS && rows.every(isValidDelegationRow);

/** Whether the row's agent has left the office since the plan was made. */
export const isRowAgentGone = (row: DelegationPlanItem, agents: readonly Agent[]): boolean =>
  !agents.some((agent) => agent.id === row.to);

export const toDelegationPlan = (
  rows: readonly DelegationPlanItem[],
): readonly DelegationPlanItem[] =>
  rows.map(({ to, title, instructions }) => ({
    to: to.trim(),
    title: title.trim(),
    instructions: instructions.trim(),
  }));

export const getPlanDelegateOptions = (
  requesterId: string,
  agents: readonly Agent[],
  currentTo?: string,
): readonly Agent[] => {
  const requester = agents.find((agent) => agent.id === requesterId);
  const allowed = requester ? getDelegates(requester, agents) : [];
  if (!currentTo || allowed.some((agent) => agent.id === currentTo)) return allowed;
  const current = agents.find((agent) => agent.id === currentTo);
  return current ? [...allowed, current] : allowed;
};
