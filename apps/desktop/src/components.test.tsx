import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PLAN_APPROVAL_TOOL, serializeDelegationPlan } from '@agents-office-app/domain';
import type { OfficeActions } from './application/actions/office-actions.ts';
import { ApprovalCard } from './components/molecules/ApprovalCard.tsx';
import { dropSettledDrafts, type PlanDrafts } from './domain/approval/delegation-plan.ts';
import { ChatComposer } from './components/molecules/ChatComposer.tsx';
import { MiniPopoverActions } from './components/molecules/MiniPopoverActions.tsx';
import { AttachmentBar, AttachmentContext } from './components/organisms/AttachmentBar.tsx';
import { AgentInspector } from './components/organisms/AgentInspector.tsx';
import { SettingsModal } from './components/organisms/SettingsModal.tsx';
import { Sidebar } from './components/organisms/Sidebar.tsx';
import { TaskModal } from './components/organisms/TaskModal.tsx';
import { TemplateContext } from './components/organisms/TemplatePicker.tsx';
import { TitleBar } from './components/organisms/TitleBar.tsx';
import { ShortcutsModal } from './components/organisms/ShortcutsModal.tsx';
import { MiniOfficePage } from './components/pages/MiniOfficePage.tsx';
import { DEFAULT_SHORTCUTS } from './domain/shell/shortcuts.ts';
import {
  applyTemplateToTaskForm,
  buildReservationInput,
  buildTaskInput,
  createTaskForm,
} from './domain/task/task-form.ts';
import { approval, log, snapshot, task } from './test-fixtures.ts';

const noop = () => {};
const actions: OfficeActions = {
  select: noop,
  openTask: noop,
  decide: noop,
  stopTask: noop,
  archiveTask: noop,
  retryTask: noop,
  resumeTask: noop,
  taskChanges: async () => [],
  sendReservation: () => {},
  cancelReservation: () => {},
  instructTask: async () => true,
  assign: async () => true,
  openTaskModal: noop,
  openAgentModal: noop,
  openSettingsModal: noop,
  openWorktreesModal: noop,
  deleteAgent: noop,
  openInFinder: noop,
  openInTerminal: noop,
  runDemo: noop,
  isBusy: () => false,
};
const busy = snapshot({
  tasks: [task('t1', { status: 'waiting_approval', title: 'リリース作業' })],
  approvals: [approval('ap1')],
  agentActivities: { a1: 'waiting_approval', p1: 'idle' },
  externalSessions: [
    {
      pid: 42,
      provider: 'codex',
      command: 'codex exec',
      cwd: '/Users/someone/app',
      observedAt: '2026-11-26T10:00:00.000Z',
    },
  ],
});

describe('desktop screens', () => {
  const host = {
    pickFiles: null,
    save: async () => '',
    onDrop: () => noop,
    onError: noop,
    macFileAccess: false,
  };

  test('attachment bar shows each file and warns about ones outside the work folder', () => {
    const bar = createElement(AttachmentBar, {
      paths: ['/w/app/a.ts', '/Users/me/Desktop/shot.png'],
      onChange: noop,
      folders: ['/w/app'],
    });
    const html = renderToStaticMarkup(createElement(AttachmentContext, { value: host }, bar));
    for (const text of ['添付', 'a.ts', 'shot.png', 'shot.pngを外す', '作業フォルダの外']) {
      expect(html).toContain(text);
    }
    const allowed = renderToStaticMarkup(
      createElement(AttachmentContext, { value: { ...host, macFileAccess: true } }, bar),
    );
    expect(allowed).not.toContain('作業フォルダの外');
    expect(renderToStaticMarkup(bar)).toBe('');
  });

  test('shortcuts dialog lists every command with its key', () => {
    const html = renderToStaticMarkup(
      createElement(ShortcutsModal, {
        bindings: { ...DEFAULT_SHORTCUTS, 'cycle-theme': null },
        onSave: noop,
        onClose: noop,
      }),
    );
    for (const text of ['社長に依頼', '設定を開く', '⌘,', '⇧⌘M', '未設定', 'すべて既定に戻す']) {
      expect(html).toContain(text);
    }
  });

  test('title bar shows slots, approvals and every command', () => {
    const html = renderToStaticMarkup(
      createElement(TitleBar, {
        health: busy.health,
        pendingApprovals: 1,
        ready: true,
        demoBusy: false,
        pinned: false,
        theme: 'light',
        shortcuts: DEFAULT_SHORTCUTS,
        onShowApprovals: noop,
        onDemo: noop,
        onNewTask: noop,
        onNewAgent: noop,
        onSettings: noop,
        onSchedules: noop,
        onProjects: noop,
        onShortcuts: noop,
        onTogglePin: noop,
        onMini: noop,
        onThemeChange: noop,
      }),
    );
    for (const text of [
      '2 / 4 枠',
      '承認待ち 1',
      'デモ実行',
      '仕事を依頼',
      '社員追加',
      '定期依頼',
      '設定',
      '小さなオフィス',
      '常に手前に表示',
      'キーボードショートカット',
      '設定 (⌘,)',
      '⌘N',
      'data-tauri-drag-region',
    ]) {
      expect(html).toContain(text);
    }
  });

  test('sidebar lists agents by team and external CLI sessions', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: busy,
        selectedId: 'a1',
        tab: 'agents',
        onTabChange: noop,
        actions,
      }),
    );
    expect(html.indexOf('経営')).toBeLessThan(html.indexOf('開発部'));
    expect(html).toContain('承認待ち');
    expect(html).toContain('PID 42');
    expect(html).toContain('~/app');
  });

  test('inspector puts the approval and live log of the selected agent on screen', () => {
    const html = renderToStaticMarkup(
      createElement(AgentInspector, {
        snapshot: busy,
        agent: busy.agents[0]!,
        taskId: null,
        logs: [log(1, { text: '\u001b[31m赤い出力\u001b[0m' }), log(2, { taskId: 'old' })],
        actions,
      }),
    );
    for (const text of [
      '許可',
      '却下',
      'git push',
      'リリース作業',
      '停止',
      'かんたん依頼',
      '赤い出力',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('line 2');
    expect(html).not.toContain('[31m');
  });

  test('inspector splits an agent into tabs and opens on the conversation when there is one', () => {
    const html = renderToStaticMarkup(
      createElement(AgentInspector, {
        snapshot: busy,
        agent: busy.agents[0]!,
        taskId: null,
        logs: [],
        actions,
      }),
    );
    for (const label of ['かんたん依頼', '依頼の会話', '社員の設定']) expect(html).toContain(label);
    const panel = (id: string) =>
      html.match(new RegExp(`<div id="inspector-panel-${id}"[^>]*>`))?.[0] ?? '';
    expect(panel('conversation')).not.toContain('hidden');
    expect(panel('quick')).toContain('hidden');
    expect(panel('settings')).toContain('hidden');
    // The reply box sits inside the conversation tab, so it stays on screen with the chat.
    expect(html.indexOf('追加の指示')).toBeGreaterThan(
      html.indexOf('id="inspector-panel-conversation"'),
    );
    expect(html.indexOf('追加の指示')).toBeLessThan(html.indexOf('id="inspector-panel-settings"'));
  });

  test('inspector waits for a just-created request instead of offering a reply to older work', () => {
    const html = renderToStaticMarkup(
      createElement(AgentInspector, {
        snapshot: busy,
        agent: busy.agents[0]!,
        taskId: 'new',
        logs: [],
        actions,
      }),
    );
    expect(html).toContain('依頼を読み込み中');
    expect(html).not.toContain('追加の指示');
    expect(html).not.toContain('リリース作業');
  });

  test('inspector opens on asking for work when the agent has no request yet', () => {
    const idle = snapshot();
    const html = renderToStaticMarkup(
      createElement(AgentInspector, {
        snapshot: idle,
        agent: idle.agents[0]!,
        taskId: null,
        logs: [],
        actions,
      }),
    );
    expect(html.match(/<div id="inspector-panel-quick"[^>]*>/)?.[0]).not.toContain('hidden');
    expect(html).toContain('かんたん依頼を書く');
  });

  test('inspector without a selection summarises the office', () => {
    const html = renderToStaticMarkup(
      createElement(AgentInspector, {
        snapshot: busy,
        agent: null,
        taskId: null,
        logs: [],
        actions,
      }),
    );
    expect(html).toContain('承認の順番待ち');
    expect(html).toContain('社員a1からの依頼');
    expect(html).toContain('デモで試す');
  });

  test('shows where an agent works outside the office', () => {
    const session = {
      pid: 7,
      provider: 'claude' as const,
      command: 'claude',
      cwd: '/Users/someone/work/site',
      observedAt: '2026-11-26T10:00:00.000Z',
    };
    const outside = snapshot({
      externalSessions: [session],
      agentActivities: { a1: 'external', p1: 'idle' },
      agentExternalSessions: { a1: session },
    });
    const inspector = renderToStaticMarkup(
      createElement(AgentInspector, {
        snapshot: outside,
        agent: outside.agents[0]!,
        taskId: null,
        logs: [],
        actions,
      }),
    );
    expect(inspector).toContain('Claude Code・~/work/site');

    const sidebar = renderToStaticMarkup(
      createElement(Sidebar, {
        snapshot: outside,
        selectedId: null,
        tab: 'agents',
        onTabChange: noop,
        actions,
      }),
    );
    expect(sidebar).toContain(`Claude Code・${outside.agents[0]!.displayName}`);

    const mini = renderToStaticMarkup(
      createElement(MiniOfficePage, {
        speeches: {},
        snapshot: outside,
        connection: 'live',
        error: null,
        selectedId: 'a1',
        theme: 'light',
        native: false,
        pinned: false,
        actions,
        onTogglePin: noop,
        onExpand: noop,
        onRetry: noop,
      }),
    );
    expect(mini).toContain('Claude Code・~/work/site');

    // A queued office request must not hide where the agent works right now.
    const queued = renderToStaticMarkup(
      createElement(MiniOfficePage, {
        speeches: {},
        snapshot: { ...outside, tasks: [task('t9', { status: 'queued', title: '待機中の依頼' })] },
        connection: 'live',
        error: null,
        selectedId: 'a1',
        theme: 'light',
        native: false,
        pinned: false,
        actions,
        onTogglePin: noop,
        onExpand: noop,
        onRetry: noop,
      }),
    );
    expect(queued).toContain('待機中の依頼');
    expect(queued).toContain('Claude Code・~/work/site');
  });

  test('mini office never allows a settings change without showing it', () => {
    const html = renderToStaticMarkup(
      createElement(MiniOfficePage, {
        speeches: {},
        snapshot: snapshot({ approvals: [approval('ap1', { toolName: 'office.update' })] }),
        connection: 'live',
        error: null,
        selectedId: 'a1',
        theme: 'light',
        native: false,
        pinned: false,
        actions,
        onTogglePin: noop,
        onExpand: noop,
        onRetry: noop,
      }),
    );
    expect(html).toContain('内容を確認');
    expect(html).not.toContain('許可');
  });

  test('mini office offers approval and expand from the popover', () => {
    const html = renderToStaticMarkup(
      createElement(MiniOfficePage, {
        speeches: {},
        snapshot: busy,
        connection: 'live',
        error: null,
        selectedId: 'a1',
        theme: 'light',
        native: true,
        pinned: true,
        actions,
        onTogglePin: noop,
        onExpand: noop,
        onRetry: noop,
      }),
    );
    for (const text of ['稼働 1', '承認 1', '拡大', '詳細を開く', '許可', '却下', '停止']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('data-compact="true"');
  });

  test('task dialog defaults to the requested agent', () => {
    const html = renderToStaticMarkup(
      createElement(
        AttachmentContext,
        { value: host },
        createElement(TaskModal, {
          snapshot: busy,
          agentId: 'p1',
          onReserve: async () => {},
          canBrowse: false,
          onPickDirectory: async () => null,
          onSubmit: async () => {},
          onClose: noop,
        }),
      ),
    );
    expect(html).toContain('<option value="p1" selected="">社長さん（社長）</option>');
    for (const label of ['添付', '次に頼む仕事を追加', '送信日時を指定'])
      expect(html).toContain(label);
    expect(html).toContain('Antigravity');
    expect(html).toContain('フォルダ選択はデスクトップアプリで利用できます');
    // Non-reserving form does not show the 4000-character limit hint.
    expect(html).not.toContain('残り 4000 文字');
  });

  test('task dialog shows prompt length limit including attachments when reserving', () => {
    const reservingHtml = renderToStaticMarkup(
      createElement(
        AttachmentContext,
        { value: host },
        createElement(TaskModal, {
          snapshot: busy,
          agentId: 'p1',
          onReserve: async () => {},
          canBrowse: false,
          onPickDirectory: async () => null,
          onSubmit: async () => {},
          onClose: noop,
          initialForm: { runAt: '', prompt: '確認して' },
        }),
      ),
    );
    expect(reservingHtml).toContain('残り 3996 文字');

    const overHtml = renderToStaticMarkup(
      createElement(
        AttachmentContext,
        { value: host },
        createElement(TaskModal, {
          snapshot: busy,
          agentId: 'p1',
          onReserve: async () => {},
          canBrowse: false,
          onPickDirectory: async () => null,
          onSubmit: async () => {},
          onClose: noop,
          initialForm: { runAt: '2099-01-01T10:00', prompt: 'あ'.repeat(3950) },
          initialAttachments: [
            '/Users/demo/project/src/first-file.ts',
            '/Users/demo/project/src/second-file.ts',
          ],
        }),
      ),
    );
    expect(overHtml).toContain('文字超過');
    expect(overHtml).toContain('4000文字まで');
    expect(overHtml).toContain('添付ファイルのパスを含む');
    expect(overHtml).toContain('role="alert"');
    expect(overHtml).toContain('aria-invalid="true"');
    expect(overHtml).toContain('依頼内容は4000文字までです');
    expect(overHtml).toContain('disabled="">予約する<kbd>');
  });

  test('task dialog offers saving the relay as a template when relay steps exist', () => {
    const templateCtx = {
      api: {
        listTemplates: async () => [],
        saveTemplate: async (input: {
          name: string;
          prompt: string;
          agentId?: string | null;
          relay?: readonly { agentId: string; prompt: string }[];
        }) => ({
          id: 'tpl-1',
          name: input.name,
          prompt: input.prompt,
          agentId: input.agentId ?? null,
          relay: input.relay ?? [],
        }),
        deleteTemplate: async () => {},
      },
      agents: busy.agents,
      teams: busy.teams,
    };
    const withoutSteps = renderToStaticMarkup(
      createElement(
        TemplateContext,
        { value: templateCtx },
        createElement(TaskModal, {
          snapshot: busy,
          agentId: 'p1',
          onReserve: async () => {},
          canBrowse: false,
          onPickDirectory: async () => null,
          onSubmit: async () => {},
          onClose: noop,
          initialForm: { prompt: '調査して', relay: [] },
        }),
      ),
    );
    expect(withoutSteps).not.toContain('リレーごと保存');

    const withSteps = renderToStaticMarkup(
      createElement(
        TemplateContext,
        { value: templateCtx },
        createElement(TaskModal, {
          snapshot: busy,
          agentId: 'p1',
          onReserve: async () => {},
          canBrowse: false,
          onPickDirectory: async () => null,
          onSubmit: async () => {},
          onClose: noop,
          initialForm: {
            prompt: '調査して',
            relay: [{ agentId: 'a1', prompt: '記事を書いて' }],
          },
        }),
      ),
    );
    expect(withSteps).toContain('リレーごと保存');
  });

  test('applying a workflow template populates relay for tasks and reservations and skips deleted agents', () => {
    const base = createTaskForm(busy.agents[0]);
    const applied = applyTemplateToTaskForm(base, busy.agents, 'テーマを調査', 'p1', [
      { agentId: 'deleted-agent', prompt: '削除済み社員の工程' },
      { agentId: 'a1', prompt: '結果を執筆' },
    ]);
    expect(applied.agentId).toBe('p1');
    expect(applied.prompt).toBe('テーマを調査');
    expect(applied.relay).toEqual([{ agentId: 'a1', prompt: '結果を執筆' }]);
    expect(buildTaskInput(applied).relay).toEqual([{ agentId: 'a1', prompt: '結果を執筆' }]);

    const reserved = applyTemplateToTaskForm(
      { ...base, runAt: '2099-01-01T10:00' },
      busy.agents,
      '定例調査',
      null,
      [{ agentId: 'a1', prompt: 'まとめ作成' }],
    );
    expect(reserved.runAt).toBe('2099-01-01T10:00');
    expect(buildReservationInput(reserved).relay).toEqual([
      { agentId: 'a1', prompt: 'まとめ作成' },
    ]);

    // Inserting a plain template without relay preserves existing relay steps.
    const kept = applyTemplateToTaskForm(applied, busy.agents, '補足事項', null, []);
    expect(kept.relay).toEqual([{ agentId: 'a1', prompt: '結果を執筆' }]);
    expect(kept.prompt).toBe('テーマを調査\n補足事項');
  });

  test('chat composer counts attachment paths and blocks submission over 4000 chars', () => {
    const empty = renderToStaticMarkup(
      createElement(ChatComposer, {
        busy: false,
        onSend: async () => true,
        voice: () => null,
      }),
    );
    expect(empty).not.toContain('maxLength="4000"');
    expect(empty).not.toContain('maxlength="4000"');
    expect(empty).toContain('残り 4000 文字');

    const withAttachment = renderToStaticMarkup(
      createElement(ChatComposer, {
        busy: false,
        onSend: async () => true,
        voice: () => null,
        initialPrompt: '見てください',
        initialAttachments: ['/work/a.ts'],
      }),
    );
    const used = '見てください\n\n添付ファイル:\n- /work/a.ts'.length;
    expect(withAttachment).toContain(`残り ${4000 - used} 文字（添付ファイルのパスを含む）`);
    expect(withAttachment).not.toContain('disabled=""');
    expect(withAttachment).not.toContain('aria-invalid="true"');

    const over = renderToStaticMarkup(
      createElement(ChatComposer, {
        busy: false,
        onSend: async () => true,
        voice: () => null,
        initialPrompt: 'あ'.repeat(3950),
        initialAttachments: [
          '/Users/demo/project/src/first-file.ts',
          '/Users/demo/project/src/second-file.ts',
        ],
      }),
    );
    expect(over).toContain('文字超過');
    expect(over).toContain('4000文字まで');
    expect(over).toContain('添付ファイルのパスを含む');
    expect(over).toContain('field-hint--error');
    expect(over).toContain('role="alert"');
    expect(over).toContain('aria-invalid="true"');
    expect(over).toContain('disabled=""');
  });
});

describe('settings dialog', () => {
  test('shows log retention and lists every external service with setup help', () => {
    const html = renderToStaticMarkup(
      createElement(SettingsModal, {
        settings: {
          commonPrompt: '',
          macFileAccess: false,
          integrations: ['gmail'],
          logRetentionDays: 30,
          autoDeleteMergedWorktree: false,
          planApproval: false,
        },
        canOpenSystemSettings: false,
        onCheckFileAccess: async () => [],
        onOpenSystemSettings: async () => undefined,
        onLoadIntegrations: async () => null,
        onCheckIntegrations: async () => ({ checkedAt: '', services: [], errors: [] }),
        onSubmit: async () => {},
        onClose: noop,
      }),
    );
    for (const label of [
      '外部サービス連携',
      'Gmail',
      'Google カレンダー',
      'Supabase',
      'Notion',
      'GitHub',
      'Slack',
    ]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('実行ログの保持日数');
    expect(html).toMatch(/<input[^>]+inputMode="numeric"[^>]+value="30"/i);
    expect(html).toContain('0 日にすると自動削除を停止します');
    expect(html).toContain('codex mcp add notion --url https://mcp.notion.com/mcp');
    expect(html).toContain('計画承認モードを有効にする');
    expect(html.match(/type="checkbox" checked=""/g)?.length).toBe(1);
    expect(html).not.toContain('Git のバージョンが古い');
  });

  test('shows guidance in settings when git is older than required or missing (#106)', () => {
    const baseProps = {
      settings: {
        commonPrompt: '',
        macFileAccess: false,
        integrations: [] as const,
        logRetentionDays: 30,
        planApproval: false,
        autoDeleteMergedWorktree: false,
      },
      canOpenSystemSettings: false,
      onCheckFileAccess: async () => [],
      onOpenSystemSettings: async () => undefined,
      onLoadIntegrations: async () => null,
      onCheckIntegrations: async () => ({ checkedAt: '', services: [], errors: [] }),
      onSubmit: async () => {},
      onClose: noop,
    };

    const supportedHtml = renderToStaticMarkup(
      createElement(SettingsModal, {
        ...baseProps,
        git: { version: '2.39.5', requiredVersion: '2.38.0', supported: true },
      }),
    );
    expect(supportedHtml).not.toContain('Git のバージョンが古い');
    expect(supportedHtml).not.toContain('Git が見つからない');

    const outdatedHtml = renderToStaticMarkup(
      createElement(SettingsModal, {
        ...baseProps,
        git: { version: '2.31.1', requiredVersion: '2.38.0', supported: false },
      }),
    );
    expect(outdatedHtml).toContain('role="alert"');
    expect(outdatedHtml).toContain('現在: 2.31.1');
    expect(outdatedHtml).toContain('推奨: 2.38.0 以上');
    expect(outdatedHtml).toContain('brew install git');

    const missingHtml = renderToStaticMarkup(
      createElement(SettingsModal, {
        ...baseProps,
        git: { version: null, requiredVersion: '2.38.0', supported: false },
      }),
    );
    expect(missingHtml).toContain('role="alert"');
    expect(missingHtml).toContain('Git が見つからない');
    expect(missingHtml).toContain('推奨: 2.38.0 以上');
  });
});

describe('delegation plan approval UI', () => {
  test('renders editable rows in ApprovalCard for delegation.plan approvals', () => {
    const html = renderToStaticMarkup(
      createElement(ApprovalCard, {
        approval: approval('ap-plan', {
          agentId: 'p1',
          toolName: PLAN_APPROVAL_TOOL,
          summary: '割り当て計画 1件',
          detail: serializeDelegationPlan([
            { to: 'a1', title: '仕様確認', instructions: 'API 仕様を確認する' },
          ]),
        }),
        agents: busy.agents,
        busy: false,
        onDecide: noop,
      }),
    );
    expect(html).toContain('割り当て計画 1件');
    expect(html).toContain('aria-label="担当社員"');
    expect(html).toContain('仕様確認');
    expect(html).toContain('API 仕様を確認する');
    expect(html).toContain('aria-label="この割り当てを削除"');
  });

  test('a card that comes back shows the edited plan, until the approval is settled', () => {
    const plan = approval('ap-plan', {
      toolName: PLAN_APPROVAL_TOOL,
      detail: serializeDelegationPlan([
        { to: 'a1', title: '残す仕事', instructions: 'x' },
        { to: 'a1', title: '消した仕事', instructions: 'y' },
      ]),
    });
    const drafts: PlanDrafts = new Map([
      ['ap-plan', [{ key: 0, to: 'a1', title: '直した件名', instructions: 'x' }]],
    ]);
    const render = () =>
      renderToStaticMarkup(
        createElement(ApprovalCard, {
          approval: plan,
          agents: busy.agents,
          drafts,
          busy: false,
          onDecide: noop,
        }),
      );
    expect(render()).toContain('直した件名');
    expect(render()).not.toContain('消した仕事');

    dropSettledDrafts(drafts, [plan]);
    expect(drafts.size).toBe(1);
    dropSettledDrafts(drafts, [{ ...plan, status: 'approved' }]);
    expect(drafts.size).toBe(0);
    expect(render()).toContain('消した仕事');
  });

  test('opens full office review from MiniPopoverActions for delegation.plan approvals', () => {
    const html = renderToStaticMarkup(
      createElement(MiniPopoverActions, {
        approval: approval('ap-plan', {
          toolName: PLAN_APPROVAL_TOOL,
          summary: '割り当て計画 1件',
        }),
        activeTask: null,
        approvalBusy: false,
        stopBusy: false,
        onDecide: noop,
        onStopTask: noop,
        onExpand: noop,
      }),
    );
    expect(html).toContain('内容を確認');
    expect(html).not.toContain('許可');
  });
});
