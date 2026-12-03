import type { AvatarSource } from '../../domain/avatar/types.ts';

export type { AvatarSource };

export const createAvatarSource = (
  fetchImage: (agentId: string) => Promise<Blob>,
  toUrl: (image: Blob) => string = (image) => URL.createObjectURL(image),
  revoke: (url: string) => void = (url) => URL.revokeObjectURL(url),
): AvatarSource => {
  const entries = new Map<string, { version: string; url: Promise<string | null> }>();
  return (agentId, version) => {
    const cached = entries.get(agentId);
    if (cached?.version === version) return cached.url;
    // A newer picture replaces the old one, so its URL is released.
    void cached?.url.then((url) => url && revoke(url));
    const url = fetchImage(agentId).then(toUrl, () => {
      // Only pictures that arrived are kept, so a failure (such as a brief disconnect) is retried
      // on the next request instead of hiding the picture for the rest of the session.
      if (entries.get(agentId)?.url === url) entries.delete(agentId);
      return null;
    });
    entries.set(agentId, { version, url });
    return url;
  };
};
