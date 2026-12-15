import type { OfficeSnapshot } from '@agents-office-app/domain';
import type { OfficeDb } from '../../db/open-db.ts';
import type { IntegrationChecker } from '../../integrations/create-integration-checker.ts';
import type { ProfileStore } from '../../profiles/profile-store.ts';
import type { createRunner } from '../../runner.ts';
import type { Scheduler } from '../../scheduler/create-scheduler.ts';
import type { VoiceInstaller } from '../../voice/install.ts';
import type { Transcriber } from '../../voice/transcribe.ts';
import type { createSseHub } from '../sse-hub.ts';

export type JsonResponse = (value: unknown, status?: number) => Response;
export type RouteServices = {
  /** Where files pasted into a request are kept. */
  attachmentsDir: string;
  db: OfficeDb;
  runner: ReturnType<typeof createRunner>;
  snapshot: () => OfficeSnapshot;
  sse: ReturnType<typeof createSseHub>;
  changed: () => void;
  requireOpen: () => void;
  profiles: ProfileStore | undefined;
  integrations: IntegrationChecker;
  scheduler: Scheduler;
  voice: Transcriber;
  voiceInstaller: VoiceInstaller;
};
