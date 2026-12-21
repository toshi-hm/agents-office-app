import type { GitVersionStatus } from './types/snapshot.ts';

export type GitSemver = Readonly<{
  major: number;
  minor: number;
  patch: number;
}>;

export const MIN_WORKTREE_GIT_VERSION = '2.31.0';
export const REQUIRED_GIT_VERSION = '2.38.0';

const REQUIRED_GIT_SEMVER: GitSemver = { major: 2, minor: 38, patch: 0 };

/** Parses `git --version` stdout (including Apple Git and platform suffixes) into a semver tuple. */
export const parseGitVersion = (raw: string): GitSemver | null => {
  const match = /\bgit\s+version\s+(\d+)\.(\d+)(?:\.(\d+))?/i.exec(raw);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] !== undefined ? Number(match[3]) : 0;
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) {
    return null;
  }
  return { major, minor, patch };
};

export const compareGitVersions = (a: GitSemver, b: GitSemver): number => {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
};

export const formatGitVersion = (version: GitSemver): string =>
  `${version.major}.${version.minor}.${version.patch}`;

export const isGitVersionAtLeast = (version: GitSemver | null, minimum: GitSemver): boolean =>
  version !== null && compareGitVersions(version, minimum) >= 0;

/** Evaluates raw `git --version` output against the required git version. */
export const evaluateGitVersion = (rawOutput: string | null): GitVersionStatus => {
  const parsed = rawOutput === null ? null : parseGitVersion(rawOutput);
  return {
    version: parsed ? formatGitVersion(parsed) : null,
    requiredVersion: REQUIRED_GIT_VERSION,
    supported: isGitVersionAtLeast(parsed, REQUIRED_GIT_SEMVER),
  };
};
