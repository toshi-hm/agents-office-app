import type { Agent, ExternalSession } from '../types/index.ts';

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
        session.cwd.startsWith(agent.workspacePath),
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
