import { AGY_MODEL_EFFORTS } from '@agents-office-app/domain';
import { describe, expect, test } from 'bun:test';
import { createAgentForm, validateAgentForm } from './domain/agent/agent-form.ts';
import { buildCreateAgentInput, buildUpdateAgentInput } from './domain/agent/agent-input.ts';
import { getDefaultTargetAgentId, groupAgentsByTeam } from './domain/agent/group-agents.ts';
import {
  DEFAULT_MODELS,
  PROVIDER_MODELS,
  getModelForProvider,
  getModelOptions,
} from './domain/agent/provider-models.ts';
import {
  canApproveDelegationRows,
  createDelegationRows,
  getPlanDelegateOptions,
  removeDelegationRow,
  toDelegationPlan,
  updateDelegationRow,
} from './domain/approval/delegation-plan.ts';
import { getPendingApprovals } from './domain/approval/pending-approvals.ts';
import { stripAnsi, toLogSegments } from './domain/conversation/log-segments.ts';
import { formatSlotMeter, getTraySummary } from './domain/office/office-summary.ts';
import { describeIntegration, toggleIntegration } from './domain/settings/integrations.ts';
import { buildSettingsInput } from './domain/settings/settings-input.ts';
import { formatRelativeTime, shortenPath } from './domain/shared/format-utils.ts';
import {
  DEFAULT_SHORTCUTS,
  checkBinding,
  comboFromEvent,
  diffFromDefaults,
  formatCombo,
  isSubmitKey,
  matchShortcut,
  menuAccelerator,
  menuAccelerators,
  parseShortcutBindings,
  worksInTextFields,
} from './domain/shell/shortcuts.ts';
import type { KeyCombo } from './domain/shell/shortcuts.ts';
import { nextTheme, parseThemePreference, resolveTheme } from './domain/shell/theme.ts';
import { filterTasks, getCurrentTask } from './domain/task/task-filter.ts';
import {
  buildTaskInput,
  changeTaskProvider,
  createTaskForm,
  deriveTaskTitle,
  isRelayComplete,
  reservationProblem,
  retargetTaskForm,
} from './domain/task/task-form.ts';
import { TEAMS, agent, approval, log, snapshot, task } from './test-fixtures.ts';

describe('roster helpers', () => {
  test('groups agents by team in sort order, keeping unknown teams', () => {
    const groups = groupAgentsByTeam(TEAMS, [
      agent('z', { teamId: 'ghost', teamName: '幽霊部' }),
      agent('e'),
      agent('m', { role: 'dept_manager' }),
    ]);
    expect(groups.map((g) => g.team.name)).toEqual(['経営', '開発部', '幽霊部']);
    expect(groups[1]!.agents.map((a) => a.id)).toEqual(['m', 'e']);
  });

  test('lists the president first, outside every team', () => {
    const groups = groupAgentsByTeam(TEAMS, [
      agent('e', { teamId: 'exec', teamName: '経営' }),
      agent('p', { role: 'president', teamId: null, teamName: null }),
    ]);
    expect(groups.map((g) => g.team.name)).toEqual(['社長', '経営', '開発部']);
    expect(groups[0]!.agents.map((a) => a.id)).toEqual(['p']);
    expect(groups[1]!.agents.map((a) => a.id)).toEqual(['e']);
  });

  test('sends no team for a president and requires one for everyone else', () => {
    const president = {
      ...createAgentForm(undefined, TEAMS),
      displayName: '社長',
      role: 'president' as const,
    };
    expect(buildCreateAgentInput(president).teamId).toBeNull();
    expect(validateAgentForm({ ...president, teamId: '' })).toBeNull();
    expect(validateAgentForm({ ...president, role: 'employee', teamId: '' })).toBe(
      'チームを選んでください',
    );
  });

  test('targets the selection, then the president', () => {
    const { agents } = snapshot();
    expect(getDefaultTargetAgentId(agents, 'a1')).toBe('a1');
    expect(getDefaultTargetAgentId(agents, null)).toBe('p1');
    expect(getDefaultTargetAgentId(agents, 'missing')).toBe('p1');
    expect(getDefaultTargetAgentId([], null)).toBe('');
  });
});

describe('task helpers', () => {
  const tasks = [
    task('queued', { status: 'queued', createdAt: '2026-01-03' }),
    task('running', { status: 'running', createdAt: '2026-01-01' }),
    task('done', { status: 'succeeded', createdAt: '2026-01-02', updatedAt: '2026-02-01' }),
    task('other', { agentId: 'p1', status: 'failed', createdAt: '2026-01-04' }),
  ];

  test('prefers running work over the queue and history', () => {
    expect(getCurrentTask(tasks, 'a1')?.id).toBe('running');
    expect(getCurrentTask(tasks, 'p1')?.id).toBe('other');
    expect(getCurrentTask(tasks, 'nobody')).toBeNull();
  });

  test('filters and orders newest first', () => {
    expect(filterTasks(tasks, 'active').map((t) => t.id)).toEqual(['queued', 'running']);
    expect(filterTasks(tasks, 'finished').map((t) => t.id)).toEqual(['other', 'done']);
    expect(filterTasks(tasks, 'all')).toHaveLength(4);
  });

  test('archives a delegated tree with its parent and restores it together', () => {
    const parent = tasks.find(({ id }) => id === 'done')!;
    const child = { ...parent, id: 'child', parentTaskId: parent.id };
    const grandchild = { ...parent, id: 'grandchild', parentTaskId: child.id };
    const tree = [{ ...parent, archivedAt: parent.updatedAt }, child, grandchild];
    expect(filterTasks(tree, 'all')).toEqual([]);
    expect(filterTasks(tree, 'archived').map(({ id }) => id)).toEqual([
      'done',
      'child',
      'grandchild',
    ]);
    expect(filterTasks([parent, child, grandchild], 'all')).toHaveLength(3);
  });

  test('derives a short title from the first line', () => {
    expect(deriveTaskTitle('\n  最初の行  \n次')).toBe('最初の行');
    const long = deriveTaskTitle('あ'.repeat(80));
    expect([...long]).toHaveLength(40);
    expect(long.endsWith('…')).toBe(true);
    // Emoji are not cut in half.
    expect(/\p{Surrogate}/u.test(deriveTaskTitle('🌱'.repeat(50)))).toBe(false);
  });
});

describe('task form', () => {
  const claude = agent('c', { provider: 'claude', model: 'opus', effort: 'high' });

  test('starts from the agent settings', () => {
    expect(createTaskForm(claude)).toMatchObject({
      agentId: 'c',
      provider: 'claude',
      model: 'opus',
      effort: 'high',
    });
  });

  test('keeps typed text when the target changes', () => {
    const form = { ...createTaskForm(claude), prompt: '下書き', title: '件' };
    expect(retargetTaskForm(form, agent('d'))).toMatchObject({
      agentId: 'd',
      provider: 'demo',
      prompt: '下書き',
      title: '件',
    });
  });

  test('selects the default model for another provider and restores the saved one on return', () => {
    const switched = changeTaskProvider(createTaskForm(claude), 'codex', claude);
    expect(switched.model).toBe(DEFAULT_MODELS[switched.provider]);
    expect(changeTaskProvider(switched, 'claude', claude).model).toBe('opus');
  });

  test('sends lined-up requests only when there are any, and only once they are filled in', () => {
    const form = { ...createTaskForm(claude), prompt: '調べて' };
    expect(buildTaskInput(form)).not.toHaveProperty('relay');
    const relay = [{ agentId: 'd', prompt: ' 書いて ' }];
    expect(buildTaskInput({ ...form, relay }).relay).toEqual([{ agentId: 'd', prompt: '書いて' }]);
    const agents = [{ id: 'd' }];
    expect(isRelayComplete(relay, agents)).toBe(true);
    // Deleted while the form was being written.
    expect(isRelayComplete(relay, [])).toBe(false);
    expect(isRelayComplete([{ agentId: '', prompt: '書いて' }], agents)).toBe(false);
    expect(isRelayComplete([{ agentId: 'd', prompt: ' ' }], agents)).toBe(false);
  });

  test('omits an empty workspace but sends an empty model', () => {
    const input = buildTaskInput({
      ...createTaskForm(agent('d', { workspacePath: '' })),
      prompt: '  調べて  ',
    });
    expect(input).toEqual({
      title: '調べて',
      prompt: '調べて',
      agentId: 'd',
      kind: 'task',
      provider: 'demo',
      model: '',
      effort: 'medium',
    });
  });

  test('sends the CLI default choice instead of falling back to the agent model', () => {
    const input = buildTaskInput({ ...createTaskForm(claude), prompt: '調べて', model: '' });
    expect(input.model).toBe('');
  });

  test('a project with folders replaces the workspace; one without keeps it', () => {
    const project = (id: string, paths: string[]) => ({
      id,
      name: id,
      directories: paths.map((path) => ({ path, git: false, github: false })),
      useWorktree: false,
      createdAt: '',
      updatedAt: '',
    });
    const projects = [project('p1', ['/repo']), project('p2', [])];
    const form = { ...createTaskForm(claude), prompt: '直して', workspacePath: '/tmp/x' };
    expect(buildTaskInput({ ...form, projectId: 'p1' }, projects)).toMatchObject({
      projectId: 'p1',
    });
    expect(buildTaskInput({ ...form, projectId: 'p1' }, projects).workspacePath).toBeUndefined();
    expect(buildTaskInput({ ...form, projectId: 'p2' }, projects)).toMatchObject({
      projectId: 'p2',
      workspacePath: '/tmp/x',
    });
    // A project deleted meanwhile is dropped.
    expect(buildTaskInput({ ...form, projectId: 'gone' }, projects).projectId).toBeUndefined();
  });

  test('checks reservation prompt length including attachments before date validation', () => {
    const now = new Date('2026-12-17T10:00:00');
    const future = '2026-12-17T12:00';
    const base = createTaskForm(claude);
    // Non-reserved requests have no 4000-char limit.
    expect(reservationProblem({ ...base, prompt: 'あ'.repeat(5000), runAt: null }, now)).toBeNull();
    // Reserved with empty or future runAt explains the 4000-char limit immediately.
    expect(reservationProblem({ ...base, prompt: 'あ'.repeat(5000), runAt: '' }, now)).toBe(
      '依頼内容は4000文字までです',
    );
    expect(reservationProblem({ ...base, prompt: 'あ'.repeat(5000), runAt: future }, now)).toBe(
      '依頼内容は4000文字までです',
    );
    // 3950 chars + 2 attachment paths pushes total over 4000.
    const attachments = [
      '/Users/demo/project/src/first-file.ts',
      '/Users/demo/project/src/second-file.ts',
    ];
    expect(
      reservationProblem({ ...base, prompt: 'あ'.repeat(3950), runAt: future }, now, attachments),
    ).toBe('依頼内容は4000文字までです');
    // Exact 4000 chars passes.
    expect(
      reservationProblem({ ...base, prompt: 'あ'.repeat(4000), runAt: future }, now),
    ).toBeNull();
  });
});

describe('agent form', () => {
  test('defaults a new agent to the first department', () => {
    const form = createAgentForm(undefined, TEAMS);
    expect(form.teamId).toBe('dev');
    expect(validateAgentForm(form)).toContain('名前');
    expect(validateAgentForm({ ...form, displayName: '新人' })).toBeNull();
  });

  test('creates without empty optional fields', () => {
    const input = buildCreateAgentInput({
      ...createAgentForm(undefined, TEAMS),
      displayName: ' 新人 ',
      model: '',
    });
    expect(input.displayName).toBe('新人');
    expect(input).not.toHaveProperty('model');
    expect(input).not.toHaveProperty('workspacePath');
  });

  test('updates only changed fields and never blanks the workspace', () => {
    const before = agent('a1', { provider: 'claude', model: 'opus' });
    const form = createAgentForm(before, TEAMS);
    expect(buildUpdateAgentInput(before, form)).toEqual({});
    expect(
      buildUpdateAgentInput(before, { ...form, model: '', workspacePath: '  ', effort: 'low' }),
    ).toEqual({ model: '', effort: 'low' });
  });
});

describe('office summaries', () => {
  test('lists pending approvals oldest first', () => {
    const list = [
      approval('new', { createdAt: '2026-02-01' }),
      approval('done', { status: 'rejected' }),
      approval('old', { createdAt: '2026-01-01', agentId: 'p1' }),
    ];
    expect(getPendingApprovals(list).map((a) => a.id)).toEqual(['old', 'new']);
    expect(getPendingApprovals(list, 'a1').map((a) => a.id)).toEqual(['new']);
  });

  test('formats the slot meter and tray summary', () => {
    expect(formatSlotMeter(snapshot().health)).toBe('2 / 4 枠');
    expect(formatSlotMeter(null)).toBe('– / 4 枠');
    expect(getTraySummary(snapshot({ approvals: [approval('x')] }))).toEqual({
      runningCount: 2,
      pendingApprovals: 1,
    });
  });

  test('formats times and paths', () => {
    const now = Date.parse('2026-11-26T12:00:00Z');
    expect(formatRelativeTime('2026-11-26T11:59:40Z', now)).toBe('たった今');
    expect(formatRelativeTime('2026-11-26T11:55:00Z', now)).toBe('5分前');
    expect(formatRelativeTime('2026-11-26T09:00:00Z', now)).toBe('3時間前');
    expect(formatRelativeTime('2026-11-24T12:00:00Z', now)).toBe('2日前');
    expect(formatRelativeTime('nope', now)).toBe('');
    expect(shortenPath('/Users/someone/work/app')).toBe('~/work/app');
    expect(shortenPath('/opt/app')).toBe('/opt/app');
  });

  test('strips terminal escape sequences', () => {
    expect(stripAnsi('\u001b[32mok\u001b[0m\r\u001b]0;title\u0007 done\tend\n')).toBe(
      'ok done\tend\n',
    );
  });
});

describe('log segments', () => {
  test('joins chunks split mid-line and mid-escape', () => {
    const segments = toLogSegments([
      log(1, { text: '調べて\u001b[3' }),
      log(2, { text: '2mいます\u001b[0m\n次の行\n' }),
    ]);
    expect(segments.map((s) => s.text)).toEqual(['調べています\n次の行']);
  });

  test('breaks the line when the stream or run changes', () => {
    const segments = toLogSegments([
      log(1, { text: 'out' }),
      log(2, { text: 'err\n', stream: 'stderr' }),
      log(3, { text: 'again', executionId: 'e2' }),
    ]);
    expect(segments.map((s) => [s.stream, s.text])).toEqual([
      ['stdout', 'out\n'],
      ['stderr', 'err\n'],
      ['stdout', 'again'],
    ]);
  });
});

const key = (value: string, patch: object = {}) => ({
  key: value,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...patch,
});

const combo = (value: string, patch: Partial<Omit<KeyCombo, 'key'>> = {}): KeyCombo => ({
  key: value,
  meta: false,
  ctrl: false,
  alt: false,
  shift: false,
  ...patch,
});

describe('keyboard shortcuts', () => {
  test('maps the default commands', () => {
    expect(matchShortcut(key('n', { metaKey: true }))).toBe('new-task');
    expect(matchShortcut(key('m', { metaKey: true, shiftKey: true }))).toBe('toggle-mini');
    expect(matchShortcut(key('r', { metaKey: true }))).toBe('refresh');
    expect(matchShortcut(key(',', { metaKey: true }))).toBe('open-settings');
    expect(matchShortcut(key('N', { metaKey: true, shiftKey: true }))).toBe('new-agent');
    expect(matchShortcut(key('Escape'))).toBe('escape');
  });

  test('asks the president with / or the ・ the same key types in Japanese', () => {
    expect(matchShortcut(key('/'))).toBe('ask-president');
    expect(matchShortcut(key('・'))).toBe('ask-president');
  });

  test('leaves other combinations alone', () => {
    expect(matchShortcut(key('n'))).toBeNull();
    expect(matchShortcut(key('m', { metaKey: true }))).toBeNull();
    expect(matchShortcut(key('r', { ctrlKey: true }))).toBeNull();
    expect(matchShortcut(key('/', { altKey: true }))).toBeNull();
  });

  test('follows the keys the user chose', () => {
    const bindings = { ...DEFAULT_SHORTCUTS, 'new-task': null, 'open-settings': combo('k') };
    expect(matchShortcut(key('n', { metaKey: true }), bindings)).toBeNull();
    expect(matchShortcut(key('k'), bindings)).toBe('open-settings');
    expect(matchShortcut(key(',', { metaKey: true }), bindings)).toBeNull();
  });

  test('reads Option combinations from the physical key', () => {
    const bindings = { ...DEFAULT_SHORTCUTS, refresh: combo('r', { alt: true }) };
    expect(matchShortcut(key('®', { altKey: true, code: 'KeyR' }), bindings)).toBe('refresh');
  });

  test('follows the typed letter on other layouts', () => {
    // Colemak types n with the key that QWERTY calls J.
    expect(matchShortcut(key('n', { metaKey: true, code: 'KeyJ' }))).toBe('new-task');
    // A layout without Latin letters falls back to the physical key.
    expect(matchShortcut(key('т', { metaKey: true, code: 'KeyN' }))).toBe('new-task');
  });

  test('leaves text editing keys to text fields', () => {
    expect(worksInTextFields(combo('n', { meta: true }))).toBe(true);
    expect(worksInTextFields(combo('k', { ctrl: true }))).toBe(false);
    expect(worksInTextFields(combo('/'))).toBe(false);
    expect(worksInTextFields(combo('ArrowLeft', { meta: true }))).toBe(false);
    expect(worksInTextFields(combo('Backspace', { meta: true }))).toBe(false);
  });

  test('never interrupts Japanese input', () => {
    expect(matchShortcut(key('Escape', { isComposing: true }))).toBeNull();
    expect(matchShortcut(key('Escape', { keyCode: 229 }))).toBeNull();
    expect(matchShortcut(key('/', { isComposing: true }))).toBeNull();
    expect(isSubmitKey(key('Enter', { metaKey: true, isComposing: true }))).toBe(false);
    expect(isSubmitKey(key('Enter', { metaKey: true }))).toBe(true);
    expect(isSubmitKey(key('Enter'))).toBe(false);
  });

  test('records what a key press makes', () => {
    expect(comboFromEvent(key('Shift', { shiftKey: true }))).toBeNull();
    expect(comboFromEvent(key('?', { shiftKey: true }))).toEqual(combo('?'));
    expect(comboFromEvent(key('K', { metaKey: true, shiftKey: true }))).toEqual(
      combo('k', { meta: true, shift: true }),
    );
  });

  test('refuses reserved and taken keys', () => {
    expect(checkBinding(DEFAULT_SHORTCUTS, 'refresh', combo('q', { meta: true }))).toEqual({
      ok: false,
      reason: 'reserved',
    });
    expect(
      checkBinding(DEFAULT_SHORTCUTS, 'refresh', combo('Enter', { meta: true, shift: true })),
    ).toEqual({ ok: false, reason: 'reserved' });
    expect(
      checkBinding(DEFAULT_SHORTCUTS, 'refresh', combo('f', { meta: true, ctrl: true })),
    ).toEqual({ ok: false, reason: 'reserved' });
    expect(checkBinding(DEFAULT_SHORTCUTS, 'refresh', combo('n', { meta: true }))).toEqual({
      ok: false,
      reason: 'taken',
      by: 'new-task',
    });
    expect(checkBinding(DEFAULT_SHORTCUTS, 'refresh', combo('ArrowUp'))).toEqual({
      ok: false,
      reason: 'needs-key',
    });
    expect(checkBinding(DEFAULT_SHORTCUTS, 'refresh', combo('r', { meta: true }))).toEqual({
      ok: true,
    });
  });

  test('stores only changes and survives broken data', () => {
    const changed = { ...DEFAULT_SHORTCUTS, refresh: combo('j', { meta: true }), 'new-task': null };
    const diff = diffFromDefaults(changed);
    expect(Object.keys(diff).sort()).toEqual(['new-task', 'refresh']);
    expect(parseShortcutBindings(JSON.parse(JSON.stringify(diff)))).toEqual(changed);
    expect(parseShortcutBindings('nope')).toEqual(DEFAULT_SHORTCUTS);
    expect(
      parseShortcutBindings({ refresh: combo('f', { meta: true, ctrl: true }) }).refresh,
    ).toBeNull();
    expect(parseShortcutBindings({ refresh: { key: 5 } })).toEqual(DEFAULT_SHORTCUTS);
    // A saved key that collides with an earlier command is dropped rather than shadowed.
    expect(parseShortcutBindings({ refresh: combo('n', { meta: true }) }).refresh).toBeNull();
  });

  test('formats keys the macOS way', () => {
    expect(formatCombo(combo('m', { meta: true, shift: true }))).toBe('⇧⌘M');
    expect(formatCombo(combo('ArrowUp', { alt: true }))).toBe('⌥↑');
    expect(formatCombo(null)).toBe('');
  });

  test('shows only Cmd with a character key in the menu bar', () => {
    expect(menuAccelerator(combo('m', { meta: true, shift: true }))).toBe('Shift+Cmd+M');
    expect(menuAccelerator(combo(',', { meta: true }))).toBe('Cmd+,');
    expect(menuAccelerator(combo('k', { meta: true, ctrl: true, alt: true }))).toBe(
      'Ctrl+Alt+Cmd+K',
    );
    // Keys the page skips in text fields, or that the menu cannot name, stay page-only.
    expect(menuAccelerator(combo('/'))).toBeNull();
    expect(menuAccelerator(combo('ArrowUp', { meta: true }))).toBeNull();
    expect(menuAccelerator(combo('+', { meta: true }))).toBeNull();
    expect(menuAccelerator(null)).toBeNull();
    const defaults = menuAccelerators(DEFAULT_SHORTCUTS);
    expect(defaults['new-task']).toBe('Cmd+N');
    expect(defaults['ask-president']).toBeNull();
    expect(defaults['open-daily-report']).toBeNull();
  });
});

describe('theme', () => {
  test('defaults to light and cycles', () => {
    expect(parseThemePreference(null)).toBe('light');
    expect(parseThemePreference('purple')).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect([nextTheme('light'), nextTheme('dark'), nextTheme('system')]).toEqual([
      'dark',
      'system',
      'light',
    ]);
  });
});

describe('settings input', () => {
  const opened = {
    commonPrompt: 'a',
    macFileAccess: true,
    integrations: ['gmail'] as const,
    logRetentionDays: 30,
    autoDeleteMergedWorktree: false,
    planApproval: false,
  };

  test('sends only what changed, so a revoked access is not restored', () => {
    expect(buildSettingsInput(opened, { ...opened, commonPrompt: 'b' })).toEqual({
      commonPrompt: 'b',
    });
    expect(buildSettingsInput(opened, { ...opened, macFileAccess: false })).toEqual({
      macFileAccess: false,
    });
    expect(buildSettingsInput(opened, { ...opened, planApproval: true })).toEqual({
      planApproval: true,
    });
    expect(buildSettingsInput(opened, opened)).toEqual({});
  });

  test('sends the retention change, including zero, on its own', () => {
    expect(buildSettingsInput(opened, { ...opened, logRetentionDays: 0 })).toEqual({
      logRetentionDays: 0,
    });
  });

  test('sends the services only when the set changed', () => {
    expect(buildSettingsInput(opened, { ...opened, integrations: ['gmail'] })).toEqual({});
    expect(buildSettingsInput(opened, { ...opened, integrations: ['gmail', 'notion'] })).toEqual({
      integrations: ['gmail', 'notion'],
    });
    expect(buildSettingsInput(opened, { ...opened, integrations: [] })).toEqual({
      integrations: [],
    });
  });
});

describe('model options', () => {
  const values = (...args: Parameters<typeof getModelOptions>) =>
    getModelOptions(...args).map((option) => option.value);

  test('offers the CLI default first, then only the provider models', () => {
    expect(values('claude', '')).toEqual([
      '',
      ...PROVIDER_MODELS.claude.map((option) => option.value),
    ]);
    expect(values('codex', 'gpt-6.2-sol')).not.toContain('claude-opus-5-5');
    expect(values('demo', '')).toEqual(['']);
  });

  test('keeps a saved model that is not in the catalogue', () => {
    expect(getModelOptions('codex', 'gpt-5.4').at(-1)).toEqual({
      value: 'gpt-5.4',
      label: 'gpt-5.4（一覧外）',
    });
  });

  test('knows the efforts of every Antigravity model it offers', () => {
    expect(PROVIDER_MODELS.agy.map((option) => option.value).sort()).toEqual(
      Object.keys(AGY_MODEL_EFFORTS).sort(),
    );
  });

  test('preselects a listed default for new agents and provider changes', () => {
    expect(createAgentForm(undefined, TEAMS).model).toBe('claude-opus-5-5');
    expect(getModelForProvider('codex', undefined)).toBe('gpt-6.1-terra');
    expect(getModelForProvider('agy', agent('c', { provider: 'claude' }))).toBe('gemini-4-neon');
    expect(getModelForProvider('demo', undefined)).toBe('');
    for (const provider of ['claude', 'codex', 'agy'] as const) {
      expect(values(provider, '')).toContain(DEFAULT_MODELS[provider]);
    }
  });

  test('keeps a saved "no model" choice for the agent own provider', () => {
    const saved = agent('c', { provider: 'codex', model: '' });
    expect(getModelForProvider('codex', saved)).toBe('');
    expect(createAgentForm(saved, TEAMS).model).toBe('');
  });

  test('keeps the saved unlisted model after another one is chosen', () => {
    expect(values('codex', 'gpt-6.2-sol', 'gpt-5.4')).toContain('gpt-5.4');
    expect(values('codex', 'gpt-5.4', 'gpt-5.4').filter((v) => v === 'gpt-5.4')).toHaveLength(1);
  });

  test('has no duplicate model within a provider', () => {
    for (const options of Object.values(PROVIDER_MODELS)) {
      expect(new Set(options.map((option) => option.value)).size).toBe(options.length);
    }
  });
});

describe('external services', () => {
  const report = {
    checkedAt: '2026-11-30T00:00:00.000Z',
    errors: [{ provider: 'agy', message: 'agy が見つかりません' }],
    services: [
      {
        id: 'github',
        links: [
          { provider: 'claude', kind: 'mcp', server: 'github', state: 'needs_auth' },
          { provider: 'claude', kind: 'shell', server: 'gh', state: 'connected' },
        ],
      },
    ],
  } as const;

  test('shows the most usable state per CLI, and unknown when a CLI could not be asked', () => {
    expect(
      describeIntegration('github', report).map((cell) => [cell.provider, cell.state, cell.text]),
    ).toEqual([
      ['claude', 'connected', '接続済み（gh）'],
      ['codex', 'missing', '未接続'],
      ['agy', 'unknown', '未確認'],
    ]);
    expect(describeIntegration('gmail', null).every((cell) => cell.state === 'unknown')).toBe(true);
  });

  test('switches one service without duplicates', () => {
    expect(toggleIntegration(['gmail'], 'gmail', true)).toEqual(['gmail']);
    expect(toggleIntegration(['gmail'], 'notion', true)).toEqual(['gmail', 'notion']);
    expect(toggleIntegration(['gmail', 'notion'], 'gmail', false)).toEqual(['notion']);
  });
});

describe('delegation plan editing helpers', () => {
  const president = agent('p1', {
    role: 'president',
    teamId: null,
    teamName: null,
    provider: 'claude',
  });
  const lead = agent('l1', {
    role: 'dept_manager',
    teamId: 'dev',
    provider: 'claude',
    displayName: '開発部長',
  });
  const staff = agent('s1', {
    role: 'employee',
    teamId: 'dev',
    provider: 'codex',
    displayName: '開発社員',
  });
  const solo = agent('s2', {
    role: 'employee',
    teamId: 'ops',
    provider: 'codex',
    displayName: '運用社員',
  });
  const demo = agent('d1', {
    role: 'employee',
    teamId: 'ops',
    provider: 'demo',
    displayName: 'デモ',
  });
  const all = [president, lead, staff, solo, demo];

  test('edits, removes, validates, and trims delegation rows', () => {
    const rows = createDelegationRows([
      { to: 'l1', title: '設計', instructions: '案を出す' },
      { to: 's2', title: '確認', instructions: '手順を確認する' },
    ]);
    expect(canApproveDelegationRows(rows)).toBe(true);

    const edited = updateDelegationRow(rows, rows[0]!.key, {
      to: 's2',
      title: '  設計更新  ',
      instructions: '  詳細を書く  ',
    });
    expect(toDelegationPlan(edited)[0]).toEqual({
      to: 's2',
      title: '設計更新',
      instructions: '詳細を書く',
    });

    const invalid = updateDelegationRow(edited, edited[0]!.key, { instructions: '   ' });
    expect(canApproveDelegationRows(invalid)).toBe(false);

    const remaining = removeDelegationRow(edited, edited[1]!.key);
    expect(remaining).toHaveLength(1);
    expect(canApproveDelegationRows(remaining)).toBe(true);

    const empty = removeDelegationRow(remaining, remaining[0]!.key);
    expect(canApproveDelegationRows(empty)).toBe(false);
  });

  test('lists allowed delegate candidates and keeps an existing non-delegate value visible', () => {
    expect(getPlanDelegateOptions('p1', all, 'l1').map((a) => a.id)).toEqual(['l1', 's2']);
    expect(getPlanDelegateOptions('l1', all, 's1').map((a) => a.id)).toEqual(['s1']);
    expect(getPlanDelegateOptions('p1', all, 's1').map((a) => a.id)).toEqual(['l1', 's2', 's1']);
  });
});
