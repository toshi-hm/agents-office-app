import { useEffect, useMemo, useState } from 'react';
import type { Agent } from '@agents-office-app/domain';
import type { AvatarSource } from '../../domain/avatar/types.ts';

type Loaded = Readonly<Record<string, Readonly<{ version: string; url: string }>>>;

const NONE: Loaded = Object.freeze({});
const RETRY_MS = 3_000;
const MAX_RETRY_MS = 60_000;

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
  const signature = agents
    .filter((agent) => Boolean(agent.avatarUpdatedAt))
    .map((agent) => `${agent.id}:${agent.avatarUpdatedAt}`)
    .join('|');

  useEffect(() => {
    const withAvatars = agents.filter(
      (agent): agent is Agent & { avatarUpdatedAt: string } => Boolean(agent.avatarUpdatedAt),
    );
    let active = true;
    // Only waits still pending are kept; each removes itself when it fires.
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const load = (agent: Agent & { avatarUpdatedAt: string }, delay: number) => {
      void source(agent.id, agent.avatarUpdatedAt).then(
        (url) => {
          if (!active) return;
          if (!url) {
            // A failed request leaves the cache, so trying again asks the server anew. The wait
            // doubles up to a minute, so a picture comes back once the server recovers without
            // the page asking for it constantly.
            const timer = setTimeout(() => {
              timers.delete(timer);
              if (active) load(agent, Math.min(delay * 2, MAX_RETRY_MS));
            }, delay);
            timers.add(timer);
            return;
          }
          setLoaded((current) =>
            current[agent.id]?.url === url
              ? current
              : { ...current, [agent.id]: { version: agent.avatarUpdatedAt, url } },
          );
        },
        () => undefined,
      );
    };
    for (const agent of withAvatars) load(agent, RETRY_MS);
    return () => {
      active = false;
      timers.forEach(clearTimeout);
    };
  }, [signature, source, retryKey]);

  return useMemo(() => {
    const current: Record<string, string> = {};
    for (const agent of agents) {
      const entry = loaded[agent.id];
      if (entry && agent.avatarUpdatedAt === entry.version) current[agent.id] = entry.url;
    }
    return current;
  }, [loaded, signature]);
};
