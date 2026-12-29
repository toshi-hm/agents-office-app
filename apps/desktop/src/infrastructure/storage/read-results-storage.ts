import { parseReadResults } from '../../domain/task/read-results.ts';
import type { ReadResults } from '../../domain/task/read-results.ts';

const STORAGE_KEY = 'agents-office:read-results';

export const loadReadResults = (): ReadResults | null => {
  try {
    return parseReadResults(JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return null;
  }
};

export const saveReadResults = (read: ReadResults): void => {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(read));
  } catch {
    // Storage is a convenience only.
  }
};
