import { RotateCcw, X } from 'lucide-react';
import { formatCombo } from '../../domain/shell/shortcuts.ts';
import type { KeyCombo } from '../../domain/shell/shortcuts.ts';
import { IconButton } from '../atoms/IconButton.tsx';

/** One command, its key, and a button that records a new key. */
export const ShortcutRow = ({
  label,
  value,
  recording,
  isDefault,
  autoFocus = false,
  onRecord,
  onStop,
  onClear,
  onReset,
}: {
  label: string;
  value: KeyCombo | null;
  recording: boolean;
  isDefault: boolean;
  /** The dialog's first row takes the focus, so ⌘↵ and Tab work from the start. */
  autoFocus?: boolean;
  onRecord: () => void;
  onStop: () => void;
  onClear: () => void;
  onReset: () => void;
}) => (
  <li className="shortcut-row">
    <span className="shortcut-row__label">{label}</span>
    <button
      type="button"
      className="shortcut-row__key"
      data-recording={recording}
      aria-label={`${label}のキー: ${value ? formatCombo(value) : '未設定'}。押して変更`}
      aria-pressed={recording}
      data-autofocus={autoFocus || undefined}
      onClick={(event) => {
        // WebKit leaves a clicked button unfocused; keep the focus in the dialog for ⌘↵ and Tab.
        event.currentTarget.focus();
        if (recording) onStop();
        else onRecord();
      }}
    >
      {recording ? (
        'キーを押してください…'
      ) : value ? (
        <kbd>{formatCombo(value)}</kbd>
      ) : (
        <span className="shortcut-row__none">未設定</span>
      )}
    </button>
    <IconButton
      aria-label={`${label}のキーを外す`}
      title="キーを外す"
      disabled={!value}
      onClick={onClear}
    >
      <X size={13} aria-hidden="true" />
    </IconButton>
    <IconButton
      aria-label={`${label}のキーを既定に戻す`}
      title="既定に戻す"
      disabled={isDefault}
      onClick={onReset}
    >
      <RotateCcw size={13} aria-hidden="true" />
    </IconButton>
  </li>
);
