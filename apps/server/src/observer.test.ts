import { expect, test } from 'bun:test';
import { createProcessObserver, parseProcessList } from './observer.ts';
import { parseCwdList } from './observer/read-processes.ts';

const processes = [
  ' 113 113 /Users/user/.loc /Users/user/.local/bin/agy --print hello',
  ' 100 100 /usr/local/bin/claude claude -p hello',
  ' 101 101 /usr/local/bin/codex codex exec hello',
  ' 104 104 /opt/bin/node node /opt/lib/claude.js --print hello',
  ' 105 105 /Users/user/.loc /Users/user/.local/share/claude/versions/2.1.330 --print hello',
  ' 999 999 /bin/sh sh -c "run claude"',
  ' 998 998 /usr/bin/grep grep codex',
  ' invalid',
].join('\n');

test('parses actual executables, including truncated macOS comm and JS entrypoints', () => {
  const observedAt = '2026-11-26T00:00:00.000Z';
  const sessions = parseProcessList(processes, new Set([101]), observedAt);
  expect(sessions.map(({ pid, provider }) => [pid, provider])).toEqual([
    [100, 'claude'],
    [104, 'claude'],
    [105, 'claude'],
    [113, 'agy'],
  ]);
  expect(
    sessions.every((session) => session.observedAt === observedAt && session.cwd === null),
  ).toBe(true);
});

test('leaves out the processes a managed CLI started itself', () => {
  // npm's codex is a node launcher; the native binary runs as its child, in the same group.
  const output = [
    ' 200 200 /opt/bin/node node /opt/bin/codex exec hello',
    ' 201 200 /opt/lib/codex /opt/lib/codex exec hello',
    ' 300 300 /opt/lib/codex /opt/lib/codex',
  ].join('\n');
  expect(parseProcessList(output, new Set([200])).map(({ pid }) => pid)).toEqual([300]);
});

test('observer refreshes with injectable process listings and managed PIDs', async () => {
  let output = processes;
  const managed = new Set([100]);
  let changes = 0;
  const observer = createProcessObserver({
    readProcesses: async () => output,
    managedPids: () => managed,
    onChange: () => {
      changes++;
    },
  });
  try {
    await observer.refresh();
    expect(observer.sessions().map(({ pid }) => pid)).toEqual([101, 104, 105, 113]);
    managed.add(104);
    expect(observer.sessions().map(({ pid }) => pid)).toEqual([101, 105, 113]);
    output = '';
    await observer.refresh();
    expect(observer.sessions()).toEqual([]);
    expect(changes).toBe(2);
  } finally {
    await observer.close();
  }
});

test('reads lsof output into each process directory', () => {
  const output = ['p100', 'fcwd', 'n/Users/user/work/app', 'p101', 'fcwd', 'n/tmp/a b', ''].join(
    '\n',
  );
  expect([...parseCwdList(output)]).toEqual([
    [100, '/Users/user/work/app'],
    [101, '/tmp/a b'],
  ]);
  const escaped = ['p102', 'n/at/a\\\\b\\tc', 'p103', 'n/tmp/\\xe6\\x97\\xa5/😀\\\\x41'].join('\n');
  expect([...parseCwdList(escaped)]).toEqual([
    [102, '/at/a\\b\tc'],
    [103, '/tmp/日/😀\\x41'],
  ]);
  expect(parseCwdList('p105\nn/a\\bb\\fc').get(105)).toBe('/a\bb\fc');
  // A plain two-letter piece between escapes is not an escape itself.
  expect(parseCwdList('p104\nn/x\\\\nt').get(104)).toBe('/x\\nt');
});

test('observer fills in each session directory and reports a directory change', async () => {
  let cwd = '/Users/user/work/app';
  let changes = 0;
  const observer = createProcessObserver({
    readProcesses: async () => ' 100 100 /usr/local/bin/claude claude',
    readCwds: async (pids) => new Map(pids.map((pid) => [pid, cwd])),
    onChange: () => {
      changes++;
    },
  });
  try {
    await observer.refresh();
    expect(observer.sessions()[0]?.cwd).toBe('/Users/user/work/app');
    cwd = '/Users/user/work/site';
    await observer.refresh();
    expect(observer.sessions()[0]?.cwd).toBe('/Users/user/work/site');
    expect(changes).toBe(2);
  } finally {
    await observer.close();
  }
});
