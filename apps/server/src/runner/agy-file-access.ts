import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * File moving and copying, inside and outside agy's sandbox. `rm` is deliberately missing: agy has
 * no automatic reviewer here, so removal goes through the Trash, where the user can undo it.
 */
const FILE_RULES = ['mv', 'cp', 'mkdir'].flatMap((name) => [
  `command(${name})`,
  `unsandboxed(${name})`,
]);

const USER_SETTINGS = join(homedir(), '.gemini', 'antigravity-cli', 'settings.json');

type Rules = Readonly<Record<string, unknown>>;

const savedRules = (path: string): Rules => {
  try {
    const { permissions } = JSON.parse(readFileSync(path, 'utf8')) as { permissions?: Rules };
    return permissions ?? {};
  } catch {
    return {};
  }
};

/**
 * The `--settings` value that lets one agy run work on files anywhere. The user's saved rules are
 * carried over, so their own denials still apply. Nothing is written to disk.
 */
export const buildAgyFileSettings = (settingsPath: string = USER_SETTINGS): string => {
  const saved = savedRules(settingsPath);
  const allow = Array.isArray(saved.allow) ? saved.allow : [];
  return JSON.stringify({
    allowNonWorkspaceAccess: true,
    permissions: { ...saved, allow: [...new Set([...allow, ...FILE_RULES])] },
  });
};
