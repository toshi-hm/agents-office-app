import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ATTACHMENTS_HEADING } from '@agents-office-app/domain';
import { attachmentsInWorktrees } from './attachments.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'attachments-')));
const top = join(root, 'repo');
const nested = join(top, 'vendor', 'lib');
mkdirSync(join(top, 'src'), { recursive: true });
mkdirSync(nested, { recursive: true });
writeFileSync(join(top, 'src', 'a.ts'), '');
writeFileSync(join(nested, 'b.ts'), '');
symlinkSync(top, join(root, 'link'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const trees = [
  { top, target: '/wt/repo-1' },
  { top: nested, target: '/wt/lib-1' },
];
const withFiles = (...paths: string[]) =>
  `直して\n\n${ATTACHMENTS_HEADING}\n${paths.map((path) => `- ${path}`).join('\n')}`;

test('attached files in a repository point at its worktree (#101)', () => {
  expect(
    attachmentsInWorktrees(withFiles(join(top, 'src', 'a.ts'), '/elsewhere/c.png'), trees),
  ).toBe(withFiles('/wt/repo-1/src/a.ts', '/elsewhere/c.png'));
});

test('a nested repository uses its own worktree', () => {
  expect(attachmentsInWorktrees(withFiles(join(nested, 'b.ts')), trees)).toBe(
    withFiles('/wt/lib-1/b.ts'),
  );
});

test('a path through a link is resolved before it is compared', () => {
  expect(attachmentsInWorktrees(withFiles(join(root, 'link', 'src', 'a.ts')), trees)).toBe(
    withFiles('/wt/repo-1/src/a.ts'),
  );
});

test('a folder whose name only begins like the repository is not inside it', () => {
  const prompt = withFiles(`${top}-other/x.ts`);
  expect(attachmentsInWorktrees(prompt, trees)).toBe(prompt);
});

test('without worktrees the request is left as it is', () => {
  const prompt = withFiles(join(top, 'src', 'a.ts'));
  expect(attachmentsInWorktrees(prompt, [])).toBe(prompt);
});
