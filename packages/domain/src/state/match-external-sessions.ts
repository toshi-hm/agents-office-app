import type { Agent, ExternalSession } from '../types/index.ts';

/** True when `path` is `directory` itself or inside it, so `/work/app-tools` is not in `/work/app`. */
const trimSlashes = (directory: string): string => directory.replace(/\/+$/, '');

const isWithin = (path: string, directory: string): boolean => {
  const base = trimSlashes(directory);
  return path === base || path.startsWith(`${base}/`) || base === '';
};

/**
 * Assigns external CLI sessions 1-to-1 so a single external process never marks every agent.
 * A session counts only when it runs in an agent's workspace; one whose directory is unknown, or
 * outside every workspace (the user's own CLI, for example), marks nobody.
 * The deepest workspace wins, so `/work/app` takes a session in `/work/app/src` before `/work` does.
 * Returns each matched agent's session, so the app can show where the agent is working.
 */
export const matchExternalSessions = (
  idleCandidates: readonly Agent[],
  externalSessions: readonly ExternalSession[],
): ReadonlyMap<string, ExternalSession> => {
  const remaining = [...externalSessions];
  const matched = new Map<string, ExternalSession>();
  const deepestFirst = idleCandidates
    .filter((agent) => agent.workspacePath)
    .sort((a, b) => trimSlashes(b.workspacePath).length - trimSlashes(a.workspacePath).length);

  for (const agent of deepestFirst) {
    const idx = remaining.findIndex(
      (session) =>
        session.provider === agent.provider &&
        session.cwd !== null &&
        isWithin(session.cwd, agent.workspacePath),
    );
    const [session] = idx === -1 ? [] : remaining.splice(idx, 1);
    if (session) matched.set(agent.id, session);
  }

  return matched;
};
