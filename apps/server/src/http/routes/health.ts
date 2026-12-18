import { version } from '../../../../../package.json';
import type { JsonResponse } from './types.ts';

/** Reports the app version from the root package.json, which releases bump (#137). */
export const health = (json: JsonResponse) => {
  return json({ ok: true, version, pid: process.pid });
};
