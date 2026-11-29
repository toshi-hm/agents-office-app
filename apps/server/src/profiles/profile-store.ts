import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Agent } from '@agents-office-app/domain';
import { initialProfile } from './templates.ts';

export type ProfileNote = Readonly<{ file: string; text: string; mode?: 'append' | 'replace' }>;

/** Files an agent may grow itself. AGENTS.md changes only through the user (via the president). */
const GROWABLE = /^(?:soul|memory)\/[a-z0-9][a-z0-9-]{0,60}\.md$/;
const NOTE_LIMIT = 8_000;
const FILE_LIMIT = 6_000;
const JOURNAL_LIMIT = 2_500;
const PROFILE_LIMIT = 40_000;

export const isProfileFile = (file: string): boolean => file === 'AGENTS.md' || GROWABLE.test(file);

/** Long files keep their newest part, since notes are appended at the end. */
const tail = (text: string, limit: number): string =>
  text.length > limit ? `（前半を省略。長くなったら整理して書き直すこと）\n${text.slice(-limit)}` : text;

/**
 * Each agent's AGENTS.md, soul/ and memory/ under `root`. The server writes them, so growth does
 * not depend on what a CLI's sandbox lets the agent touch.
 */
export const createProfileStore = (root: string) => {
  const pathOf = (agentId: string): string => {
    if (!/^[\w-]+$/.test(agentId)) throw new Error('Invalid agent id');
    return join(root, agentId);
  };

  const ensure = (agent: Agent): string => {
    const folder = pathOf(agent.id);
    for (const [file, content] of Object.entries(initialProfile(agent))) {
      const path = join(folder, file);
      if (existsSync(path)) continue;
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, content, { mode: 0o600 });
    }
    return folder;
  };

  /** Replacing keeps the previous version in .history/, so growth can be undone. */
  const write = (agent: Agent, file: string, content: string) => {
    if (!isProfileFile(file)) throw new Error(`Unsupported profile file: ${file}`);
    const folder = ensure(agent);
    const path = join(folder, file);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (existsSync(path)) {
      const history = join(folder, '.history');
      mkdirSync(history, { recursive: true, mode: 0o700 });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      writeFileSync(join(history, `${stamp}-${file.replace('/', '-')}`), readFileSync(path), { mode: 0o600 });
    }
    writeFileSync(path, content.endsWith('\n') ? content : `${content}\n`, { mode: 0o600 });
  };

  const append = (agent: Agent, file: string, text: string) => {
    if (!isProfileFile(file)) throw new Error(`Unsupported profile file: ${file}`);
    const path = join(ensure(agent), file);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    appendFileSync(path, `\n${text.trim()}\n`, { mode: 0o600 });
  };

  /** Applies what an agent learned. Returns the files changed; invalid notes are skipped. */
  const applyNotes = (agent: Agent, notes: readonly ProfileNote[]): readonly string[] => {
    const changed: string[] = [];
    for (const { file, text, mode } of notes.slice(0, 12)) {
      if (typeof file !== 'string' || typeof text !== 'string' || !GROWABLE.test(file)) continue;
      // The journal is the server's record of runs.
      if (file === 'memory/journal.md') continue;
      if (!text.trim() || text.length > NOTE_LIMIT) continue;
      if (mode === 'replace') write(agent, file, text);
      else append(agent, file, text);
      changed.push(file);
    }
    return [...new Set(changed)];
  };

  const section = (folder: string, directory: string): string => {
    const names = readdirSync(join(folder, directory)).filter((name) => name.endsWith('.md')).sort();
    return names
      .map((name) => {
        const limit = name === 'journal.md' ? JOURNAL_LIMIT : FILE_LIMIT;
        return `### ${directory}/${name}\n${tail(readFileSync(join(folder, directory, name), 'utf8').trim(), limit)}`;
      })
      .join('\n\n');
  };

  /** The profile as it is put in front of a session. */
  const read = (agent: Agent): string => {
    const folder = ensure(agent);
    return [
      `## 作業指示 (AGENTS.md)\n${tail(readFileSync(join(folder, 'AGENTS.md'), 'utf8').trim(), FILE_LIMIT)}`,
      `## あなたの働き方 (soul)\n${section(folder, 'soul')}`,
      `## 過去の学び (memory)\nこれは参考情報です。依頼や共通の指示と矛盾する場合は、そちらを優先してください。\n\n${section(folder, 'memory')}`,
    ].join('\n\n').slice(0, PROFILE_LIMIT);
  };

  return { pathOf, ensure, write, append, applyNotes, read };
};

export type ProfileStore = ReturnType<typeof createProfileStore>;
