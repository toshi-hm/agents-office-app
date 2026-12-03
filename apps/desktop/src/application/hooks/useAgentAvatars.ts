import { useEffect, useState } from 'react';
import type { Agent } from '@agents-office-app/domain';
import type { AvatarSource } from '../../domain/avatar/types.ts';

const EMPTY_AVATARS: Readonly<Record<string, string>> = Object.freeze({});

/**
 * Resolves cached avatar object URLs for all agents at the page boundary, so atoms and molecules
 * receive plain URL strings via props without reading context or stores.
 */
export const useAgentAvatars = (
  agents: readonly Agent[],
  source: AvatarSource,
): Readonly<Record<string, string>> => {
  const [urls, setUrls] = useState<Readonly<Record<string, string>>>(EMPTY_AVATARS);
  const signature = agents
    .filter((agent) => Boolean(agent.avatarUpdatedAt))
    .map((agent) => `${agent.id}:${agent.avatarUpdatedAt}`)
    .join('|');

  useEffect(() => {
    if (!signature) {
      setUrls(EMPTY_AVATARS);
      return;
    }
    let active = true;
    const withAvatars = agents.filter(
      (agent): agent is Agent & { avatarUpdatedAt: string } => Boolean(agent.avatarUpdatedAt),
    );
    void Promise.all(
      withAvatars.map(async (agent) => {
        const url = await source(agent.id, agent.avatarUpdatedAt);
        return [agent.id, url] as const;
      }),
    ).then((entries) => {
      if (!active) return;
      const next: Record<string, string> = {};
      for (const [id, url] of entries) {
        if (url) next[id] = url;
      }
      setUrls(next);
    });
    return () => {
      active = false;
    };
  }, [signature, source]);

  return urls;
};
