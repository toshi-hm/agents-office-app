import { COMMON_PROMPT_LIMIT } from '@agents-office-app/domain';
import type { OfficeSettings } from '@agents-office-app/domain';
import { readJsonBody, text } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

export const updateSettings = async (
  request: Request,
  json: JsonResponse,
  { db, changed, requireOpen }: Pick<RouteServices, 'db' | 'changed' | 'requireOpen'>,
) => {
  const input = await readJsonBody<OfficeSettings>(
    request,
    {
      commonPrompt: (value) => text(value) && (value as string).length <= COMMON_PROMPT_LIMIT,
    },
    ['commonPrompt'],
  );
  requireOpen();
  const settings = db.updateSettings(input);
  changed();
  return json({ settings });
};
