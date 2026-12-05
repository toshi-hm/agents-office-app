import type { JsonResponse, RouteServices } from './types.ts';

export const getSnapshot = (json: JsonResponse, { snapshot }: Pick<RouteServices, 'snapshot'>) => {
  return json(snapshot());
};
