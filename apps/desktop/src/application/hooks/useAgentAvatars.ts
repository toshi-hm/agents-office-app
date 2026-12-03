import { useEffect, useState } from 'react';
import type { Agent } from '@agents-office-app/domain';
import type { AvatarSource } from '../../domain/avatar/types.ts';

const EMPTY_AVATARS: Readonly<Record<string, string>> = Object.freeze({});

/**
 * Resolves cached avatar object URLs for all agents at the page boundary, so atoms and molecules
 * receive plain URL strings via props without reading context or stores. Each avatar is shown as
 * soon as its own request finishes, so one slow image never holds back the others.
 */
export const useAgentAvatars = (
  agents: readonly Agent[],
  source: AvatarSource,
  /** Changes when the connection comes back, so pictures that failed to load are asked for again. */
  retryKey: unknown = null,
): Readonly<Record<string, string>> => {
  const [urls, setUrls] = useState<Readonly<Record<string, string>>>(EMPTY_AVATARS);
  const signature = agents
    .filter((agent) => Boolean(agent.avatarUpdatedAt))
    .map((agent) => `${agent.id}:${agent.avatarUpdatedAt}`)
    .join('|');

  useEffect(() => {
    const withAvatars = agents.filter(
      (agent): agent is Agent & { avatarUpdatedAt: string } => Boolean(agent.avatarUpdatedAt),
    );
    const wanted = new Set(withAvatars.map((agent) => agent.id));
    // Agents without an avatar (any more) fall back to their initials straight away; the others
    // keep their current image until the new version arrives.
    setUrls((current) => {
      const kept = Object.entries(current).filter(([id]) => wanted.has(id));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept);
    });
    let active = true;
    for (const agent of withAvatars) {
      void source(agent.id, agent.avatarUpdatedAt).then(
        (url) => {
          if (!active) return;
          setUrls((current) => {
            if (url) return current[agent.id] === url ? current : { ...current, [agent.id]: url };
            if (!(agent.id in current)) return current;
            const { [agent.id]: _removed, ...rest } = current;
            return rest;
          });
        },
        () => undefined,
      );
    }
    return () => {
      active = false;
    };
  }, [signature, source, retryKey]);

  return urls;
};
