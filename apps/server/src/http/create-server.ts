import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { evaluateGitVersion, type GitVersionStatus } from '@agents-office-app/domain';
import { OfficeError, now, openOfficeDb } from '../db.ts';
import { startLogRetention } from '../db/log-retention.ts';
import { startAttachmentRetention } from '../attachment-retention.ts';
import { createProcessObserver, type ObserverOptions } from '../observer.ts';
import {
  createIntegrationChecker,
  type IntegrationChecker,
} from '../integrations/create-integration-checker.ts';
import { createProfileStore } from '../profiles/profile-store.ts';
import { detectGitVersion } from '../projects/git.ts';
import { createRunner } from '../runner.ts';
import { createScheduler } from '../scheduler/create-scheduler.ts';
import { withProject } from './routes/create-task.ts';
import {
  createWidgetFeedWriter,
  type WidgetFeedWriterOptions,
} from '../widget/create-widget-feed-writer.ts';
import { applyCorsHeaders } from './cors.ts';
import { createVoiceInstaller } from '../voice/install.ts';
import { createTranscriber } from '../voice/transcribe.ts';
import { handleRequest } from './handle-request.ts';
import { ATTACHMENT_MAX_BYTES } from './routes/save-attachment.ts';
import { createSseHub } from './sse-hub.ts';
import { logServerError } from '../log-server-error.ts';

export type OfficeServerOptions = {
  token: string;
  port?: number;
  dbPath?: string;
  /** Where agent profiles live. Defaults to `agents/` beside the database; none for in-memory. */
  profileRoot?: string;
  /** Where speech recognition is kept. Defaults to `voice/` beside the database. */
  voiceDir?: string;
  /** Where pasted files are kept. Defaults to `attachments/` beside the database. */
  attachmentsDir?: string;
  demoStepMs?: number;
  heartbeatMs?: number;
  observer?: Pick<ObserverOptions, 'intervalMs' | 'readProcesses'>;
  /** Asks the CLIs for their MCP servers. Nothing is asked until a check is requested. */
  integrations?: IntegrationChecker;
  /** Omit to skip writing data for the macOS widgets. */
  widgetFeed?: Omit<WidgetFeedWriterOptions, 'snapshot'>;
  /** How often schedules are checked; 0 turns the timer off. The clock is for tests. */
  schedules?: Readonly<{ intervalMs?: number; now?: () => Date }>;
  /** Pre-resolved git version status (primarily for tests). */
  gitStatus?: GitVersionStatus;
  /** Custom git version probe run once at startup (primarily for tests). */
  checkGitVersion?: () => Promise<GitVersionStatus>;
};

export const createOfficeServer = (options: OfficeServerOptions) => {
  if (!options.token) throw new Error('A non-empty bearer token is required');
  const db = openOfficeDb(options.dbPath);
  const sse = createSseHub();
  const { publish } = sse;
  let closing: Promise<void> | undefined;

  const dataDir =
    options.dbPath && options.dbPath !== ':memory:' ? dirname(options.dbPath) : undefined;
  const profileRoot = options.profileRoot ?? (dataDir && join(dataDir, 'agents'));
  const profiles = profileRoot ? createProfileStore(profileRoot) : undefined;
  for (const agent of db.snapshot().agents) profiles?.ensure(agent);
  const integrations = options.integrations ?? createIntegrationChecker();
  let gitStatus: GitVersionStatus | undefined = options.gitStatus;
  let widgets: ReturnType<typeof createWidgetFeedWriter> | undefined;

  const changed = () => {
    widgets?.schedule();
    if (sse.hasSubscribers()) publish({ type: 'snapshot', snapshot: snapshot() });
  };

  const runner = createRunner(db, publish, changed, options.demoStepMs, profiles, integrations);
  const observer = createProcessObserver({
    ...options.observer,
    managedPids: runner.managedPids,
    onChange: changed,
  });
  const snapshot = () => {
    const current = db.snapshot(observer.sessions());
    const withGit = gitStatus ? { ...current, git: gitStatus } : current;
    if (!profiles) return withGit;
    return {
      ...withGit,
      agents: withGit.agents.map((agent) => ({ ...agent, profilePath: profiles.pathOf(agent.id) })),
    };
  };

  const requireOpen = () => {
    if (closing) throw new OfficeError(503, 'バックエンドを終了しています');
  };

  const scheduler = createScheduler({
    db,
    enqueue: runner.enqueue,
    prepare: (input) => withProject(input, db),
    changed,
    now: options.schedules?.now,
    intervalMs: options.schedules?.intervalMs ?? 20_000,
  });
  const voiceInstaller = createVoiceInstaller(
    options.voiceDir ?? join(dataDir ?? tmpdir(), dataDir ? 'voice' : 'agents-office-voice'),
  );
  const voice = createTranscriber(voiceInstaller);
  const attachmentsDir =
    options.attachmentsDir ??
    join(dataDir ?? tmpdir(), dataDir ? 'attachments' : 'agents-office-attachments');
  const services = {
    attachmentsDir,
    db,
    runner,
    snapshot,
    sse,
    changed,
    requireOpen,
    profiles,
    integrations,
    scheduler,
    voice,
    voiceInstaller,
  };

  let server;
  try {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: options.port ?? 4318,
      // Room for an attached file (ATTACHMENT_MAX_BYTES); speech and pictures are far smaller.
      maxRequestBodySize: ATTACHMENT_MAX_BYTES + 1024 * 1024,
      async fetch(request, instance) {
        const headers = applyCorsHeaders(request);
        try {
          return await handleRequest(
            request,
            headers,
            () => instance.timeout(request, 0),
            options.token,
            services,
          );
        } catch (error) {
          if (error instanceof OfficeError)
            return Response.json({ error: error.message }, { status: error.status, headers });
          logServerError('HTTP request handling failed', error);
          return Response.json(
            { error: 'バックエンドでエラーが発生しました' },
            { status: 500, headers },
          );
        }
      },
    });
  } catch (error) {
    void scheduler.close();
    void observer.close();
    db.close();
    throw error;
  }
  if (options.widgetFeed) widgets = createWidgetFeedWriter({ ...options.widgetFeed, snapshot });
  const stopLogRetention = startLogRetention(db);
  const stopAttachmentRetention = startAttachmentRetention(db, attachmentsDir);
  if (!gitStatus) {
    const probeGit = options.checkGitVersion ?? detectGitVersion;
    void probeGit()
      .then((status) => {
        gitStatus = status;
        if (!closing) changed();
      })
      .catch((error: unknown) => {
        logServerError('Initial git version check failed', error);
        gitStatus = evaluateGitVersion(null);
        if (!closing) changed();
      });
  }
  runner.dispatch();
  widgets?.schedule();

  // The widget feed is rewritten on each beat so a stale timestamp means the backend is gone.
  const heartbeat = setInterval(() => {
    publish({ type: 'heartbeat', timestamp: now() });
    // Compare with the actual snapshots clients received, not with the previous heartbeat.
    // An error can have been published and expired between two beats, e.g. during sleep.
    if (sse.hasSubscribers()) {
      const current = snapshot();
      if (sse.hasExpiredError(current)) publish({ type: 'snapshot', snapshot: current });
    }
    widgets?.schedule();
  }, options.heartbeatMs ?? 20_000);
  const port = server.port!;
  return {
    server,
    port,
    baseUrl: 'http://127.0.0.1:' + port,
    integrations,
    close() {
      return (closing ??= Promise.resolve().then(async () => {
        clearInterval(heartbeat);
        stopLogRetention();
        // A request still being prepared takes its worktrees back before the database closes.
        const sending = scheduler.close();
        sse.close();
        const stopped = server.stop(true);
        try {
          await Promise.all([
            sending,
            stopAttachmentRetention(),
            observer.close(),
            runner.close(),
            voice.close(),
            voiceInstaller.cancel(),
            stopped,
          ]);
        } finally {
          widgets?.close();
          db.close();
        }
      }));
    },
  };
};
