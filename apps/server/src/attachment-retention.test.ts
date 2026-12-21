import { expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TaskStatus } from '@agents-office-app/domain';
import { startAttachmentRetention } from './attachment-retention.ts';
import { openOfficeDb } from './db.ts';
import { createOfficeServer } from './server.ts';

const old = new Date('2000-01-01T00:00:00.000Z');
const attachment = (directory: string, name: string, date = old) => {
  const folder = join(directory, name);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, 'image.png');
  writeFileSync(path, 'image');
  utimesSync(folder, date, date);
  return path;
};
const waitForRemoval = async (path: string) => {
  for (let attempts = 0; existsSync(path) && attempts < 100; attempts++) await Bun.sleep(5);
  expect(existsSync(path)).toBe(false);
};

test('server startup removes expired attachments but keeps recent and referenced files', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'office-attachment-retention-'));
  const attachments = join(directory, 'attachments');
  const expired = attachment(attachments, 'expired');
  const recent = attachment(attachments, 'recent', new Date());
  const referenced = attachment(attachments, 'referenced');
  const completed = attachment(attachments, 'completed');
  const dbPath = join(directory, 'office.sqlite');
  const db = openOfficeDb(dbPath);
  try {
    const task = db.createTask({ title: 'waiting', prompt: referenced, agentId: 'agent-demo' });
    db.setTaskStatus(task.id, 'waiting_approval');
    const done = db.createTask({ title: 'done', prompt: completed, agentId: 'agent-demo' });
    db.finishTask(done.id, 'succeeded', null);
  } finally {
    db.close();
  }
  const office = createOfficeServer({
    token: 'secret',
    port: 0,
    dbPath,
    schedules: { intervalMs: 0 },
  });
  try {
    await waitForRemoval(expired);
    await waitForRemoval(completed);
    expect(existsSync(join(attachments, 'expired'))).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(referenced)).toBe(true);
  } finally {
    await office.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('every unfinished task status protects prompt and context paths until completion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'office-attachment-retention-'));
  const db = openOfficeDb();
  const paths: string[] = [];
  const statuses: TaskStatus[] = ['queued', 'running', 'waiting_approval', 'delegated'];
  for (const status of statuses) {
    for (const field of ['prompt', 'context']) {
      const path = attachment(directory, `${status}-${field}`);
      const task = db.createTask({
        title: status,
        prompt: field === 'prompt' ? `Read "${path}"` : 'Read the context',
        agentId: 'agent-demo',
      });
      if (field === 'context') db.addContext(task.id, `Read "${path}"`);
      db.setTaskStatus(task.id, status);
      paths.push(path);
    }
  }
  const sentinel = attachment(directory, 'unreferenced');
  const stop = startAttachmentRetention(db, directory, 10);
  try {
    await waitForRemoval(sentinel);
    for (const path of paths) expect(existsSync(path)).toBe(true);
    db.sql.run("UPDATE tasks SET completedAt = ?, status = 'cancelled'", [old.toISOString()]);
    for (const path of paths) await waitForRemoval(path);
  } finally {
    await stop();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('zero disables cleanup, later sweeps reread settings, and symlinks and external files stay intact', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'office-attachment-retention-'));
  const db = openOfficeDb();
  const attachments = join(directory, 'attachments');
  const expired = attachment(attachments, 'expired');
  const external = attachment(directory, 'external');
  symlinkSync(join(directory, 'external'), join(attachments, 'linked'));
  const loose = join(attachments, 'loose.png');
  writeFileSync(loose, 'image');
  utimesSync(loose, old, old);
  db.updateSettings({ logRetentionDays: 0 });
  const stop = startAttachmentRetention(db, attachments, 10);
  try {
    await Bun.sleep(30);
    expect(existsSync(expired)).toBe(true);
    db.updateSettings({ logRetentionDays: 1 });
    await waitForRemoval(expired);
    expect(existsSync(external)).toBe(true);
    expect(existsSync(join(attachments, 'linked'))).toBe(true);
    expect(existsSync(loose)).toBe(true);
  } finally {
    await stop();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a missing attachment directory is ignored and stopping prevents later sweeps', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'office-attachment-retention-'));
  const db = openOfficeDb();
  const attachments = join(directory, 'missing');
  const stop = startAttachmentRetention(db, attachments, 10);
  await Bun.sleep(20);
  await stop();
  db.close();
  try {
    const path = attachment(attachments, 'after-stop');
    await Bun.sleep(30);
    expect(existsSync(path)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('pending reservations, enabled schedules, and unstarted relay steps protect attachments until cleared', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'office-attachment-retention-'));
  const db = openOfficeDb();
  const reservationPrompt = attachment(directory, 'reservation-prompt');
  const reservationRelay = attachment(directory, 'reservation-relay');
  const enabledSchedule = attachment(directory, 'enabled-schedule');
  const disabledSchedule = attachment(directory, 'disabled-schedule');
  const relayStep = attachment(directory, 'relay-step');
  const sentinel = attachment(directory, 'unreferenced');

  const reservation = db.createReservation({
    title: 'reserved',
    prompt: `Check ${reservationPrompt}`,
    agentId: 'agent-demo',
    runAt: '2099-01-01T00:00:00.000Z',
    relay: [{ agentId: 'agent-demo', prompt: `Follow up with ${reservationRelay}` }],
  });
  const activeSchedule = db.createSchedule({
    title: 'daily',
    prompt: `Daily ${enabledSchedule}`,
    agentId: 'agent-demo',
    time: '09:00',
    weekdays: [1, 2, 3, 4, 5],
    enabled: true,
  });
  db.createSchedule({
    title: 'paused',
    prompt: `Paused ${disabledSchedule}`,
    agentId: 'agent-demo',
    time: '09:00',
    weekdays: [1],
    enabled: false,
  });
  const relayTask = db.createTask({
    title: 'relay-parent',
    prompt: 'Step 1',
    agentId: 'agent-demo',
    relay: [{ agentId: 'agent-demo', prompt: `Step 2 with ${relayStep}` }],
  });

  const stop = startAttachmentRetention(db, directory, 10);
  try {
    await waitForRemoval(sentinel);
    await waitForRemoval(disabledSchedule);
    expect(existsSync(reservationPrompt)).toBe(true);
    expect(existsSync(reservationRelay)).toBe(true);
    expect(existsSync(enabledSchedule)).toBe(true);
    expect(existsSync(relayStep)).toBe(true);

    db.deleteSchedule(reservation.id);
    await waitForRemoval(reservationPrompt);
    await waitForRemoval(reservationRelay);

    db.updateSchedule(activeSchedule.id, { enabled: false });
    await waitForRemoval(enabledSchedule);

    db.finishTask(relayTask.id, 'cancelled', null);
    await waitForRemoval(relayStep);
  } finally {
    await stop();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
