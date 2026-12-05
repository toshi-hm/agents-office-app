import { useEffect, useMemo, useState } from 'react';
import type { Agent } from '@agents-office-app/domain';
import type { AvatarSource } from '../../domain/avatar/types.ts';

type Loaded = Readonly<Record<string, Readonly<{ version: string; url: string }>>>;

const NONE: Loaded = Object.freeze({});
const RETRY_MS = 3_000;
const MAX_RETRY_MS = 60_000;
const BATCH_MS = 50;

/**
 * Resolves cached avatar object URLs for all agents at the page boundary, so atoms and molecules
 * receive plain URL strings via props without reading context or stores. Each avatar is shown as
 * soon as its own request finishes, so one slow image never holds back the others. Only the
 * current version of each picture is handed out: while a new one loads, the agent shows its
 * initials rather than an older URL that may already be released.
 */
export const useAgentAvatars = (
  agents: readonly Agent[],
  source: AvatarSource,
  /** Changes when the connection comes back, so pictures that failed to load are asked for again. */
  retryKey: unknown = null,
): Readonly<Record<string, string>> => {
  const [loaded, setLoaded] = useState<Loaded>(NONE);
  const signature = JSON.stringify(
    agents.flatMap((agent) =>
      agent.avatarUpdatedAt ? ([[agent.id, agent.avatarUpdatedAt]] as const) : [],
    ),
  );
  const targets = useMemo(
    () => JSON.parse(signature) as readonly (readonly [string, string])[],
    [signature],
  );

  useEffect(() => {
    let active = true;
    // Pictures that arrive close together are shown in one update, so the office is not redrawn
    // once per picture on a cold start.
    const arrived = new Map<string, Readonly<{ version: string; url: string }>>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flushSoon = () => {
      if (flushTimer) return;
      flushTimer = setTimeout(() => {
        flushTimer = null;
        if (!active || arrived.size === 0) return;
        const batch = [...arrived];
        arrived.clear();
        setLoaded((current) => {
          const changed = batch.filter(([id, entry]) => current[id]?.url !== entry.url);
          return changed.length ? { ...current, ...Object.fromEntries(changed) } : current;
        });
      }, BATCH_MS);
    };
    // Only waits still pending are kept; each removes itself when it fires.
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const load = (id: string, version: string, delay: number) => {
      void source(id, version).then(
        (url) => {
          if (!active) return;
          if (!url) {
            // A failed request leaves the cache, so trying again asks the server anew. The wait
            // doubles up to a minute, so a picture comes back once the server recovers without
            // the page asking for it constantly.
            const timer = setTimeout(() => {
              timers.delete(timer);
              if (active) load(id, version, Math.min(delay * 2, MAX_RETRY_MS));
            }, delay);
            timers.add(timer);
            return;
          }
          arrived.set(id, { version, url });
          flushSoon();
        },
        () => undefined,
      );
    };
    for (const [id, version] of targets) load(id, version, RETRY_MS);
    return () => {
      active = false;
      timers.forEach(clearTimeout);
      if (flushTimer) clearTimeout(flushTimer);
    };
  }, [targets, source, retryKey]);

  return useMemo(() => {
    const current: Record<string, string> = {};
    for (const [id, version] of targets) {
      const entry = loaded[id];
      if (entry && version === entry.version) current[id] = entry.url;
    }
    return current;
  }, [loaded, targets]);
};
