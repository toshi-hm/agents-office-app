import type { RouteServices } from './types.ts';

export const streamEvents = (
  headers: Headers,
  disableIdleTimeout: () => void,
  { sse, snapshot }: Pick<RouteServices, 'sse' | 'snapshot'>,
) => {
  disableIdleTimeout();
  return sse.events(headers, snapshot);
};
