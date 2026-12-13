import { Keyboard, Minimize2, ShieldAlert } from 'lucide-react';
import type { OfficeHealth } from '@agents-office-app/domain';
import { withShortcut } from '../../domain/shell/shortcuts.ts';
import type { ShortcutBindings } from '../../domain/shell/shortcuts.ts';
import type { ThemePreference } from '../../domain/shell/theme.ts';
import { IconButton } from '../atoms/IconButton.tsx';
import { PinButton } from '../atoms/PinButton.tsx';
import { OfficeCommandButtons } from '../molecules/OfficeCommandButtons.tsx';
import { SlotMeter } from '../molecules/SlotMeter.tsx';
import { ThemeToggle } from '../molecules/ThemeToggle.tsx';

export type TitleBarProps = {
  health: OfficeHealth | null;
  pendingApprovals: number;
  ready: boolean;
  demoBusy: boolean;
  pinned: boolean;
  theme: ThemePreference;
  shortcuts: ShortcutBindings;
  onShowApprovals: () => void;
  onDemo: () => void;
  onNewTask: () => void;
  onNewAgent: () => void;
  onSettings: () => void;
  onSchedules: () => void;
  onProjects: () => void;
  onShortcuts: () => void;
  onTogglePin: () => void;
  onMini: () => void;
  onThemeChange: (theme: ThemePreference) => void;
};

export const TitleBar = (props: TitleBarProps) => {
  const { health, pendingApprovals, pinned, theme, shortcuts } = props;
  // Tauri drags only from the element carrying the attribute, so passive children repeat it.
  return (
    <header className="titlebar" data-tauri-drag-region>
      <h1 className="titlebar__title" data-tauri-drag-region>
        Agents Office
      </h1>
      <SlotMeter health={health} />
      {pendingApprovals > 0 && (
        <button
          type="button"
          className="approval-badge"
          title={withShortcut('承認待ちを表示', shortcuts['show-approval'])}
          onClick={props.onShowApprovals}
        >
          <ShieldAlert size={14} aria-hidden="true" />
          承認待ち {pendingApprovals}
        </button>
      )}
      <div className="titlebar__spacer" data-tauri-drag-region />
      <OfficeCommandButtons
        ready={props.ready}
        demoBusy={props.demoBusy}
        shortcuts={shortcuts}
        onDemo={props.onDemo}
        onNewTask={props.onNewTask}
        onNewAgent={props.onNewAgent}
        onSettings={props.onSettings}
        onSchedules={props.onSchedules}
        onProjects={props.onProjects}
      />
      <PinButton pinned={pinned} iconSize={15} onToggle={props.onTogglePin} />
      <button
        type="button"
        className="button button--quiet"
        onClick={props.onMini}
        title={withShortcut('小さなオフィス', shortcuts['toggle-mini'])}
      >
        <Minimize2 size={14} aria-hidden="true" />
        <span className="titlebar__label">小さなオフィス</span>
      </button>
      <ThemeToggle theme={theme} onChange={props.onThemeChange} />
      <IconButton
        aria-label="キーボードショートカット"
        title={withShortcut('キーボードショートカット', shortcuts['open-shortcuts'])}
        onClick={props.onShortcuts}
      >
        <Keyboard size={15} aria-hidden="true" />
      </IconButton>
    </header>
  );
};
