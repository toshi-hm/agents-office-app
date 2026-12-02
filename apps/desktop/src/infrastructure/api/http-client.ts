/** Typed REST client for the Bun backend (docs/architecture/api-contract.md). */
import type { BackendConfig } from '../../domain/ports/desktop-bridge.ts';
import type { OfficeRepository } from '../../domain/ports/office-repository.ts';
import { createEndpoints } from './endpoints.ts';
import { createTransport } from './transport.ts';
import type { FetchLike } from './transport.ts';

export const createApiClient = (
  resolveConfig: () => Promise<BackendConfig>,
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
): OfficeRepository => {
  const { config, resetConfig, request, requestBinary } = createTransport(resolveConfig, fetchImpl);

  return {
    /** Forget the resolved address and token (the backend may have restarted). */
    resetConfig,
    eventsUrl: async (): Promise<string> => {
      const { baseUrl, token } = await config();
      return `${baseUrl}/api/events${token ? `?token=${encodeURIComponent(token)}` : ''}`;
    },
    ...createEndpoints(request, requestBinary),
  };
};

export type ApiClient = OfficeRepository;
