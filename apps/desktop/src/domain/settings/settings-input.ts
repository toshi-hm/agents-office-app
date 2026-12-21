import type { OfficeSettings, UpdateSettingsInput } from '@agents-office-app/domain';

const sameMembers = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value) => b.includes(value));

/**
 * Only what the user changed in this dialog is sent, so saving one setting never restores an old
 * value of another that was changed elsewhere meanwhile.
 */
export const buildSettingsInput = (
  opened: OfficeSettings,
  form: OfficeSettings,
): UpdateSettingsInput => ({
  ...(JSON.stringify(form.costLimits) !== JSON.stringify(opened.costLimits)
    ? { costLimits: form.costLimits }
    : {}),
  ...(form.logRetentionDays !== opened.logRetentionDays
    ? { logRetentionDays: form.logRetentionDays }
    : {}),
  ...(form.commonPrompt !== opened.commonPrompt ? { commonPrompt: form.commonPrompt } : {}),
  ...(form.macFileAccess !== opened.macFileAccess ? { macFileAccess: form.macFileAccess } : {}),
  ...(sameMembers(form.integrations, opened.integrations)
    ? {}
    : { integrations: form.integrations }),
});
