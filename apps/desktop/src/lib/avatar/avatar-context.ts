import { createContext, useContext, useEffect, useState } from 'react';
import type { Agent } from '@agents-office-app/domain';
import type { AvatarSource } from './avatar-cache.ts';

export const AvatarSourceContext = createContext<AvatarSource | null>(null);

/** The agent's face picture as an image URL, or null while loading or when none is set. */
export const useAvatarUrl = (agent: Agent | undefined): string | null => {
  const source = useContext(AvatarSourceContext);
  const agentId = agent?.id;
  const version = agent?.avatarUpdatedAt ?? null;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!source || !agentId || !version) return;
    let current = true;
    void source(agentId, version).then((next) => {
      if (current) setUrl(next);
    });
    return () => {
      current = false;
    };
  }, [source, agentId, version]);
  return url;
};
