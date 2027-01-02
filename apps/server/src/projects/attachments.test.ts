import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ATTACHMENTS_HEADING } from '@agents-office-app/domain';
import { attachmentsInWorktrees } from './attachments.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'attachments-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const top = join(root, 'repo');
const nested = join(top, 'vendor', 'lib');
const target = join(root, 'wt-repo');
const nestedTarget = join(root, 'wt-lib');
const git = (cwd: string, ...args: string[]) => {
  const result = Bun.spawnSync(['git', '-C', cwd, ...args], { stdout: 'pipe', stderr: 'pipe' });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
};
const init = (repo: string, worktree: string, files: string[]) => {
  mkdirSync(repo, { recursive: true });
  git(repo, 'init');
  for (const file of files) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), 'committed');
  }
  git(repo, 'add', '--', ...files);
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
    'commit',
    '-m',
    'fixture\n\nCo-Authored-By: Codex <noreply@openai.com>',
  );
  git(repo, 'worktree', 'add', '--detach', worktree);
};
init(top, target, ['src/a.ts', 'dirty.md', 'staged.md', 'missing.md', 'deleted.md', 'spec[1].md']);
init(nested, nestedTarget, ['b.ts']);
symlinkSync(top, join(root, 'link'));
writeFileSync(join(top, 'dirty.md'), 'local edits');
writeFileSync(join(top, 'staged.md'), 'staged edits');
git(top, 'add', 'staged.md');
writeFileSync(join(top, 'spec[1].md'), 'literal path edits');
writeFileSync(join(top, 'new.md'), 'untracked notes');
writeFileSync(join(target, 'new.md'), 'a different file created in the worktree');
writeFileSync(join(top, 'ignored.md'), 'ignored notes');
writeFileSync(join(target, 'ignored.md'), 'old ignored notes');
writeFileSync(join(top, '.git', 'info', 'exclude'), 'ignored.md\n');
git(top, 'config', 'status.showUntrackedFiles', 'no');
rmSync(join(target, 'missing.md'));
rmSync(join(top, 'deleted.md'));

const commitOf = (repo: string) =>
  Bun.spawnSync(['git', '-C', repo, 'rev-parse', 'HEAD']).stdout.toString().trim();
const trees = [
  { top, target, base: commitOf(top) },
  { top: nested, target: nestedTarget, base: commitOf(nested) },
];
const withFiles = (...paths: string[]) =>
  `直して\n\n${ATTACHMENTS_HEADING}\n${paths.map((path) => `- ${path}`).join('\n')}`;

test('clean attached files in a repository point at its worktree (#101)', async () => {
  expect(
    await attachmentsInWorktrees(withFiles(join(top, 'src', 'a.ts'), '/elsewhere/c.png'), trees),
  ).toBe(withFiles(join(target, 'src', 'a.ts'), '/elsewhere/c.png'));
});

test('a nested repository uses its own worktree', async () => {
  expect(await attachmentsInWorktrees(withFiles(join(nested, 'b.ts')), trees)).toBe(
    withFiles(join(nestedTarget, 'b.ts')),
  );
});

test('a path through a link is resolved before it is compared', async () => {
  expect(await attachmentsInWorktrees(withFiles(join(root, 'link', 'src', 'a.ts')), trees)).toBe(
    withFiles(join(target, 'src', 'a.ts')),
  );
});

test('untracked, ignored, modified and staged attachments retain their original paths (#142)', async () => {
  const prompt = withFiles(
    ...['new.md', 'ignored.md', 'dirty.md', 'staged.md'].map((file) => join(top, file)),
  );
  expect(await attachmentsInWorktrees(prompt, trees)).toBe(prompt);
});

test('a modified attachment through a symlink retains the selected path', async () => {
  const prompt = withFiles(join(root, 'link', 'dirty.md'));
  expect(await attachmentsInWorktrees(prompt, trees)).toBe(prompt);
});

test('missing worktree files and deleted original files retain their paths', async () => {
  const prompt = withFiles(join(top, 'missing.md'), join(top, 'deleted.md'));
  expect(await attachmentsInWorktrees(prompt, trees)).toBe(prompt);
});

test('Git checks attachment names as literal paths', async () => {
  const prompt = withFiles(join(top, 'spec[1].md'));
  expect(await attachmentsInWorktrees(prompt, trees)).toBe(prompt);
});

test('a failed Git status check retains the original path', async () => {
  const original = join(root, 'not-a-repo');
  mkdirSync(original);
  writeFileSync(join(original, 'src.md'), 'notes');
  writeFileSync(join(target, 'src.md'), 'old notes');
  const prompt = withFiles(join(original, 'src.md'));
  expect(await attachmentsInWorktrees(prompt, [{ top: original, target, base: 'HEAD' }])).toBe(
    prompt,
  );
});

test('a folder whose name only begins like the repository is not inside it', async () => {
  const prompt = withFiles(`${top}-other/x.ts`);
  expect(await attachmentsInWorktrees(prompt, trees)).toBe(prompt);
});

test('without worktrees the request is left as it is', async () => {
  const prompt = withFiles(join(top, 'src', 'a.ts'));
  expect(await attachmentsInWorktrees(prompt, [])).toBe(prompt);
});

test('a file committed again since the worktree was made keeps its original path', async () => {
  const repo = join(root, 'later');
  const worktree = join(root, 'wt-later');
  init(repo, worktree, ['spec.md', 'kept.md']);
  const tree = { top: repo, target: worktree, base: commitOf(repo) };
  const commit = (cwd: string, content: string) => {
    writeFileSync(join(cwd, 'spec.md'), content);
    git(cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qam', content);
  };
  const spec = withFiles(join(repo, 'spec.md'));
  const inWorktree = withFiles(join(worktree, 'spec.md'));

  // The agent's own edits still count as the attached file (#101).
  writeFileSync(join(worktree, 'spec.md'), 'agent edits');
  expect(await attachmentsInWorktrees(spec, [tree])).toBe(inWorktree);

  commit(repo, 'v2');
  expect(await attachmentsInWorktrees(spec, [tree])).toBe(spec);
  expect(await attachmentsInWorktrees(withFiles(join(repo, 'kept.md')), [tree])).toBe(
    withFiles(join(worktree, 'kept.md')),
  );
  // A folder is a place to work in, so it stays in the worktree.
  expect(await attachmentsInWorktrees(withFiles(repo), [tree])).toBe(withFiles(worktree));

  // Once merged, both sides hold the same version again.
  expect(await attachmentsInWorktrees(spec, [{ ...tree, mergedCommit: commitOf(repo) }])).toBe(
    inWorktree,
  );
  commit(worktree, 'v2');
  expect(await attachmentsInWorktrees(spec, [tree])).toBe(inWorktree);
});
