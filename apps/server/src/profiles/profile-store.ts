import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { tailText } from '@agents-office-app/domain';
import type { Agent } from '@agents-office-app/domain';
import { byteLength, tailBytes } from '../text-bytes.ts';
import { describeRole, initialProfile } from './templates.ts';

export type ProfileNote = Readonly<{ file: string; text: string; mode?: 'append' | 'replace' }>;

/** Files an agent may grow itself. AGENTS.md changes only through the user (via the president). */
const GROWABLE = /^(?:soul|memory)\/[a-z0-9][a-z0-9-]{0,60}\.md$/;
const NOTE_LIMIT = 8_000;
const FILE_LIMIT = 6_000;
const JOURNAL_LIMIT = 2_500;
const PROFILE_BYTES = 120_000;
const FILES_PER_DIRECTORY = 15;
/** Headings and notes around each file. */
const HEADING_BYTES = 200;
/** The generated description of the role. */
const ROLE_BYTES = 1_000;

export const isProfileFile = (file: string): boolean => file === 'AGENTS.md' || GROWABLE.test(file);

/** Long files keep their newest part, since notes are appended at the end. */
const tail = (text: string, limit: number): string =>
  text.length > limit
    ? `（前半を省略。長くなったら整理して書き直すこと）\n${tailText(text, limit)}`
    : text;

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
      writeFileSync(join(history, `${stamp}-${file.replace('/', '-')}`), readFileSync(path), {
        mode: 0o600,
      });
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

  /**
   * With more files than fit, those every profile starts with come first (lessons and the user's
   * feedback among them), then the ones written last.
   */
  const listFiles = (agent: Agent, folder: string, directory: string): readonly string[] => {
    const initial = initialProfile(agent);
    return readdirSync(join(folder, directory))
      .filter((name) => name.endsWith('.md'))
      .map((name) => {
        const file = `${directory}/${name}`;
        return { file, rank: file in initial ? Infinity : statSync(join(folder, file)).mtimeMs };
      })
      .sort((a, b) => (a.rank === b.rank ? 0 : b.rank - a.rank))
      .slice(0, FILES_PER_DIRECTORY)
      .map(({ file }) => file)
      .sort();
  };

  /**
   * The profile as it is put in front of a session, within about `maxBytes`. AGENTS.md gets up to
   * a third; the other files share the rest, each keeping its newest part.
   */
  const read = (agent: Agent, maxBytes = PROFILE_BYTES): string => {
    const folder = ensure(agent);
    const soul = listFiles(agent, folder, 'soul');
    const memory = listFiles(agent, folder, 'memory');
    const budget = Math.max(
      0,
      maxBytes - ROLE_BYTES - HEADING_BYTES * (soul.length + memory.length + 3),
    );
    const load = (file: string, limit: number, share: number) =>
      tailBytes(tail(readFileSync(join(folder, file), 'utf8').trim(), limit), share);
    const instructions = load('AGENTS.md', FILE_LIMIT, Math.floor(budget / 3));
    const share = Math.floor(
      (budget - byteLength(instructions)) / Math.max(1, soul.length + memory.length),
    );
    const section = (files: readonly string[]) =>
      files
        .map(
          (file) =>
            `### ${file}\n${load(file, file === 'memory/journal.md' ? JOURNAL_LIMIT : FILE_LIMIT, share)}`,
        )
        .join('\n\n');
    return [
      describeRole(agent),
      `## 作業指示 (AGENTS.md)\n${instructions}`,
      `## あなたの働き方 (soul)\n${section(soul)}`,
      `## 過去の学び (memory)\nこれは参考情報です。依頼や共通の指示と矛盾する場合は、そちらを優先してください。\n\n${section(memory)}`,
    ].join('\n\n');
  };

  return { pathOf, ensure, write, append, applyNotes, read };
};

export type ProfileStore = ReturnType<typeof createProfileStore>;
