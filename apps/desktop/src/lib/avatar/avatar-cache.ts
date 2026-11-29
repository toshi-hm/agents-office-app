/** Loads face pictures once per version and hands out object URLs for <img>. */
export type AvatarSource = (agentId: string, version: string) => Promise<string | null>;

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
    const url = fetchImage(agentId).then(toUrl, () => null);
    entries.set(agentId, { version, url });
    return url;
  };
};
