import { describe, expect, test } from 'bun:test';
import {
  compareGitVersions,
  evaluateGitVersion,
  parseGitVersion,
  REQUIRED_GIT_VERSION,
} from './git-version.ts';

describe('git version parsing and evaluation (#106)', () => {
  test('parses standard, Apple Git, two-part, and suffixed version outputs', () => {
    expect(parseGitVersion('git version 2.39.5 (Apple Git-154)\n')).toEqual({
      major: 2,
      minor: 39,
      patch: 5,
    });
    expect(parseGitVersion('git version 2.31.1')).toEqual({ major: 2, minor: 31, patch: 1 });
    expect(parseGitVersion('git version 2.38')).toEqual({ major: 2, minor: 38, patch: 0 });
    expect(parseGitVersion('git version 2.38.0.windows.1')).toEqual({
      major: 2,
      minor: 38,
      patch: 0,
    });
    expect(parseGitVersion('git version 2.47.1-rc1')).toEqual({ major: 2, minor: 47, patch: 1 });
    expect(parseGitVersion('not a git output')).toBeNull();
    expect(parseGitVersion('')).toBeNull();
  });

  test('compares semver tuples by major, minor, then patch', () => {
    expect(
      compareGitVersions({ major: 2, minor: 31, patch: 1 }, { major: 2, minor: 38, patch: 0 }),
    ).toBeLessThan(0);
    expect(
      compareGitVersions({ major: 2, minor: 38, patch: 0 }, { major: 2, minor: 38, patch: 0 }),
    ).toBe(0);
    expect(
      compareGitVersions({ major: 2, minor: 38, patch: 1 }, { major: 2, minor: 38, patch: 0 }),
    ).toBeGreaterThan(0);
    expect(
      compareGitVersions({ major: 3, minor: 0, patch: 0 }, { major: 2, minor: 99, patch: 99 }),
    ).toBeGreaterThan(0);
  });

  test('evaluates whether installed git satisfies the required version', () => {
    expect(evaluateGitVersion('git version 2.38.0\n')).toEqual({
      version: '2.38.0',
      requiredVersion: REQUIRED_GIT_VERSION,
      supported: true,
    });
    expect(evaluateGitVersion('git version 2.39.5 (Apple Git-154)\n')).toEqual({
      version: '2.39.5',
      requiredVersion: REQUIRED_GIT_VERSION,
      supported: true,
    });
    expect(evaluateGitVersion('git version 2.37.1 (Apple Git-137.1)\n')).toEqual({
      version: '2.37.1',
      requiredVersion: REQUIRED_GIT_VERSION,
      supported: false,
    });
    expect(evaluateGitVersion('git version 2.31.1\n')).toEqual({
      version: '2.31.1',
      requiredVersion: REQUIRED_GIT_VERSION,
      supported: false,
    });
    expect(evaluateGitVersion(null)).toEqual({
      version: null,
      requiredVersion: REQUIRED_GIT_VERSION,
      supported: false,
    });
    expect(evaluateGitVersion('usage: git ...')).toEqual({
      version: null,
      requiredVersion: REQUIRED_GIT_VERSION,
      supported: false,
    });
  });
});
