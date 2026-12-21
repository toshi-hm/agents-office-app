import type { CostLimits, OfficeSettings, UpdateSettingsInput } from '@agents-office-app/domain';

const EMPTY_COST_LIMITS: CostLimits = {
  dailyUsd: null,
  monthlyUsd: null,
  agentDailyUsd: {},
};

const sameMembers = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value) => b.includes(value));

const sameCostLimits = (a?: CostLimits, b?: CostLimits): boolean => {
  const left = a ?? EMPTY_COST_LIMITS;
  const right = b ?? EMPTY_COST_LIMITS;
  if (left.dailyUsd !== right.dailyUsd || left.monthlyUsd !== right.monthlyUsd) return false;
  const leftKeys = Object.keys(left.agentDailyUsd);
  const rightKeys = Object.keys(right.agentDailyUsd);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) =>
        Object.hasOwn(right.agentDailyUsd, key) &&
        left.agentDailyUsd[key] === right.agentDailyUsd[key],
    )
  );
};

/**
 * Only what the user changed in this dialog is sent, so saving one setting never restores an old
 * value of another that was changed elsewhere meanwhile.
 */
export const buildSettingsInput = (
  opened: OfficeSettings,
  form: OfficeSettings,
): UpdateSettingsInput => ({
  ...(sameCostLimits(form.costLimits, opened.costLimits) ? {} : { costLimits: form.costLimits }),
  ...(form.logRetentionDays !== opened.logRetentionDays
    ? { logRetentionDays: form.logRetentionDays }
    : {}),
  ...(form.commonPrompt !== opened.commonPrompt ? { commonPrompt: form.commonPrompt } : {}),
  ...(form.macFileAccess !== opened.macFileAccess ? { macFileAccess: form.macFileAccess } : {}),
  ...(form.autoDeleteMergedWorktree !== opened.autoDeleteMergedWorktree
    ? { autoDeleteMergedWorktree: form.autoDeleteMergedWorktree }
    : {}),
  ...(form.planApproval !== opened.planApproval ? { planApproval: form.planApproval } : {}),
  ...(sameMembers(form.integrations, opened.integrations)
    ? {}
    : { integrations: form.integrations }),
});
