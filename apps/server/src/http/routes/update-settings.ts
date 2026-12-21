import {
  COMMON_PROMPT_LIMIT,
  INTEGRATION_IDS,
  isLogRetentionDays,
  isCostLimits,
} from '@agents-office-app/domain';
import type { UpdateSettingsInput } from '@agents-office-app/domain';
import { OfficeError } from '../../db/error.ts';
import { readJsonBody, text } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

export const updateSettings = async (
  request: Request,
  json: JsonResponse,
  {
    db,
    changed,
    requireOpen,
    runner,
  }: Pick<RouteServices, 'db' | 'changed' | 'requireOpen'> & Partial<Pick<RouteServices, 'runner'>>,
) => {
  const input = await readJsonBody<UpdateSettingsInput>(request, {
    commonPrompt: (value) => {
      if (!text(value)) return false;
      if (value.length > COMMON_PROMPT_LIMIT) {
        return `共通の事前プロンプトは${COMMON_PROMPT_LIMIT}文字までです`;
      }
      return true;
    },
    macFileAccess: (value) => typeof value === 'boolean',
    logRetentionDays: isLogRetentionDays,
    planApproval: (value) => typeof value === 'boolean',
    costLimits: isCostLimits,
    autoDeleteMergedWorktree: (value) => typeof value === 'boolean',
    integrations: (value) =>
      Array.isArray(value) &&
      value.every((id) => (INTEGRATION_IDS as readonly unknown[]).includes(id)),
  });
  if (!Object.keys(input).length) throw new OfficeError(400, '変更する設定を指定してください');
  requireOpen();
  const settings = db.updateSettings(input);
  if (input.costLimits !== undefined) runner?.dispatch();
  changed();
  return json({ settings });
};
