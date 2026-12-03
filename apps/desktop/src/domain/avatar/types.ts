/** Loads face pictures once per version and hands out object URLs for <img>. */
export type AvatarSource = (agentId: string, version: string) => Promise<string | null>;
