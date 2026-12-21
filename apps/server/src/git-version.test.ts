import { describe, expect, test } from 'bun:test';
import {
  evaluateGitVersion,
  REQUIRED_GIT_VERSION,
  type OfficeSnapshot,
} from '@agents-office-app/domain';
import { createOfficeServer } from './http/create-server.ts';
import { detectGitVersion } from './projects/git.ts';

const fetchSnapshot = async (baseUrl: string, token: string): Promise<OfficeSnapshot> => {
  const response = await fetch(`${baseUrl}/api/snapshot`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.status).toBe(200);
  return (await response.json()) as OfficeSnapshot;
};

/** Poll until the async startup probe publishes `snapshot.git` (bounded). */
const waitForGit = async (
  baseUrl: string,
  token: string,
  timeoutMs = 2000,
): Promise<OfficeSnapshot> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const snapshot = await fetchSnapshot(baseUrl, token);
    if (snapshot.git !== undefined || Date.now() >= deadline) return snapshot;
    await Bun.sleep(10);
  }
};

describe('server startup git version check (#106)', () => {
  test('detectGitVersion reads the installed git binary', async () => {
    const status = await detectGitVersion();
    expect(status.requiredVersion).toBe(REQUIRED_GIT_VERSION);
    expect(status.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test('exposes outdated git status in snapshot after startup check', async () => {
    const token = 'git-check-token';
    const office = createOfficeServer({
      token,
      port: 0,
      dbPath: ':memory:',
      schedules: { intervalMs: 0 },
      checkGitVersion: async () => evaluateGitVersion('git version 2.31.1\n'),
    });
    try {
      const snapshot = await waitForGit(office.baseUrl, token);
      expect(snapshot.git).toEqual({
        version: '2.31.1',
        requiredVersion: REQUIRED_GIT_VERSION,
        supported: false,
      });
    } finally {
      await office.close();
    }
  });

  test('exposes supported git status when git meets requirement', async () => {
    const token = 'git-ok-token';
    const office = createOfficeServer({
      token,
      port: 0,
      dbPath: ':memory:',
      schedules: { intervalMs: 0 },
      gitStatus: evaluateGitVersion('git version 2.39.5 (Apple Git-154)\n'),
    });
    try {
      const snapshot = await fetchSnapshot(office.baseUrl, token);
      expect(snapshot.git).toEqual({
        version: '2.39.5',
        requiredVersion: REQUIRED_GIT_VERSION,
        supported: true,
      });
    } finally {
      await office.close();
    }
  });

  test('falls back to unsupported null version when startup probe throws', async () => {
    const token = 'git-fail-token';
    const office = createOfficeServer({
      token,
      port: 0,
      dbPath: ':memory:',
      schedules: { intervalMs: 0 },
      checkGitVersion: async () => {
        throw new Error('git not found');
      },
    });
    try {
      const snapshot = await waitForGit(office.baseUrl, token);
      expect(snapshot.git).toEqual({
        version: null,
        requiredVersion: REQUIRED_GIT_VERSION,
        supported: false,
      });
    } finally {
      await office.close();
    }
  });
});
