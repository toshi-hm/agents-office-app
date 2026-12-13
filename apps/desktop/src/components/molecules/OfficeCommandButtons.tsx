import { CalendarClock, FolderKanban, Play, Plus, Settings, UserPlus } from 'lucide-react';
import { formatCombo, withShortcut } from '../../domain/shell/shortcuts.ts';
import type { ShortcutBindings } from '../../domain/shell/shortcuts.ts';

/** The title bar's ways to put the office to work. */
export const OfficeCommandButtons = ({
  ready,
  demoBusy,
  shortcuts,
  onDemo,
  onNewTask,
  onNewAgent,
  onSettings,
  onSchedules,
  onProjects,
}: {
  ready: boolean;
  demoBusy: boolean;
  shortcuts: ShortcutBindings;
  onDemo: () => void;
  onNewTask: () => void;
  onNewAgent: () => void;
  onSettings: () => void;
  onSchedules: () => void;
  onProjects: () => void;
}) => (
  <>
    <button
      type="button"
      className="button button--quiet"
      disabled={!ready || demoBusy}
      onClick={onDemo}
      title="デモ社員に仕事を割り当てて、オフィスの動きを確認します"
    >
      <Play size={14} aria-hidden="true" />
      <span className="titlebar__label">デモ実行</span>
    </button>
    <button
      type="button"
      className="button button--primary"
      disabled={!ready}
      onClick={onNewTask}
      title={withShortcut('仕事を依頼', shortcuts['new-task'])}
    >
      <Plus size={15} aria-hidden="true" />
      <span>仕事を依頼</span>
      {shortcuts['new-task'] && (
        <kbd className="titlebar__label">{formatCombo(shortcuts['new-task'])}</kbd>
      )}
    </button>
    <button
      type="button"
      className="button button--quiet"
      disabled={!ready}
      onClick={onNewAgent}
      title={withShortcut('社員を追加', shortcuts['new-agent'])}
    >
      <UserPlus size={14} aria-hidden="true" />
      <span className="titlebar__label">社員追加</span>
    </button>
    <button
      type="button"
      className="button button--quiet"
      disabled={!ready}
      onClick={onSchedules}
      title={withShortcut('決まった曜日と時刻に社員へ依頼します', shortcuts['open-schedules'])}
    >
      <CalendarClock size={14} aria-hidden="true" />
      <span className="titlebar__label">定期依頼</span>
    </button>
    <button
      type="button"
      className="button button--quiet"
      disabled={!ready}
      onClick={onProjects}
      title="依頼で使う作業フォルダをプロジェクトとしてまとめます"
    >
      <FolderKanban size={14} aria-hidden="true" />
      <span className="titlebar__label">プロジェクト</span>
    </button>
    <button
      type="button"
      className="button button--quiet"
      disabled={!ready}
      onClick={onSettings}
      title={withShortcut('設定', shortcuts['open-settings'])}
    >
      <Settings size={14} aria-hidden="true" />
      <span className="titlebar__label">設定</span>
    </button>
  </>
);
