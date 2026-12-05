import type { Agent, ExternalSession } from '../types/index.ts';

/** True when `path` is `directory` itself or inside it, so `/work/app-tools` is not in `/work/app`. */
const isWithin = (path: string, directory: string): boolean => {
  const base = directory.replace(/\/+$/, '');
  return path === base || path.startsWith(`${base}/`) || base === '';
};

/**
 * Assigns external CLI sessions 1-to-1 so a single external process never marks every agent.
 * Returns each matched agent's session, so the app can show where the agent is working.
 */
export const matchExternalSessions = (
  idleCandidates: readonly Agent[],
  externalSessions: readonly ExternalSession[],
): ReadonlyMap<string, ExternalSession> => {
  const remaining = [...externalSessions];
  const matched = new Map<string, ExternalSession>();

  for (const agent of idleCandidates) {
    if (!agent.workspacePath) continue;
    const idx = remaining.findIndex(
      (session) =>
        session.provider === agent.provider &&
        session.cwd !== null &&
        isWithin(session.cwd, agent.workspacePath),
    );
    const [session] = idx === -1 ? [] : remaining.splice(idx, 1);
    if (session) matched.set(agent.id, session);
  }

  for (const agent of idleCandidates) {
    if (matched.has(agent.id)) continue;
    const idx = remaining.findIndex(
      (session) => session.provider === agent.provider && session.cwd === null,
    );
    const [session] = idx === -1 ? [] : remaining.splice(idx, 1);
    if (session) matched.set(agent.id, session);
  }

  return matched;
};
