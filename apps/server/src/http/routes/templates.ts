import type { TemplateInput } from '@agents-office-app/domain';
import { readJsonBody, taskFields } from '../parse-body.ts';
import type { JsonResponse, RouteServices } from './types.ts';

export const saveTemplate = async (
  request: Request,
  json: JsonResponse,
  { db, requireOpen }: RouteServices,
  id?: string,
) => {
  const input = await readJsonBody<TemplateInput>(
    request,
    {
      name: taskFields.title,
      prompt: taskFields.prompt,
      agentId: (value: unknown) => value === null || taskFields.agentId(value),
      relay: taskFields.relay,
    },
    ['name', 'prompt'],
  );
  requireOpen();
  return json({ template: db.saveTemplate(input, id) }, id ? 200 : 201);
};
