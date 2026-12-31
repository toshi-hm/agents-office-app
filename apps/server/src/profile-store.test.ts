import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openOfficeDb } from './db/open-db.ts';
import { createProfileStore } from './profiles/profile-store.ts';

const root = mkdtempSync(join(tmpdir(), 'profiles-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test('lessons and feedback stay in the profile however many topic files there are', () => {
  const db = openOfficeDb();
  try {
    const agent = db.snapshot().agents[0]!;
    const profiles = createProfileStore(root);
    profiles.append(agent, 'memory/lessons.md', 'LESSON');
    profiles.append(agent, 'memory/user-feedback.md', 'FEEDBACK');
    for (let index = 10; index < 30; index += 1) {
      const file = `memory/api-${index}.md`;
      profiles.write(agent, file, `TOPIC-${index}`);
      // The lower the number, the newer the file.
      utimesSync(join(profiles.pathOf(agent.id), file), 1_800_000_000, 1_800_000_000 - index);
    }
    const profile = profiles.read(agent);
    expect(profile).toContain('LESSON');
    expect(profile).toContain('FEEDBACK');
    // Fifteen places, four of them for the files every profile starts with.
    expect([...(profile.match(/TOPIC-\d+/g) ?? [])]).toEqual(
      Array.from({ length: 11 }, (_, index) => `TOPIC-${index + 10}`),
    );
  } finally {
    db.close();
  }
});
