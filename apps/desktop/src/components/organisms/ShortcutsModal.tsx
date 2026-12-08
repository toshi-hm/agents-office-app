import { useEffect, useState } from 'react';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFINITIONS,
  checkBinding,
  comboFromEvent,
  describeBindingCheck,
  isDefaultBinding,
} from '../../domain/shell/shortcuts.ts';
import type { KeyCombo, ShortcutBindings, ShortcutCommand } from '../../domain/shell/shortcuts.ts';
import { ShortcutRow } from '../molecules/ShortcutRow.tsx';
import { ModalDialog } from './ModalDialog.tsx';

const GROUPS = [...new Set(SHORTCUT_DEFINITIONS.map((definition) => definition.group))];

/** Lists every keyboard shortcut and lets the user give each command a key of their own. */
export const ShortcutsModal = ({
  bindings,
  onSave,
  onClose,
}: {
  bindings: ShortcutBindings;
  onSave: (bindings: ShortcutBindings) => void;
  onClose: () => void;
}) => {
  const [draft, setDraft] = useState(bindings);
  const [recording, setRecording] = useState<ShortcutCommand | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const assign = (command: ShortcutCommand, value: KeyCombo | null) => {
    setDraft((current) => ({ ...current, [command]: value }));
    setMessage(null);
  };

  const reset = (command: ShortcutCommand) => {
    const fallback = DEFAULT_SHORTCUTS[command];
    const problem = fallback && describeBindingCheck(checkBinding(draft, command, fallback));
    if (problem) setMessage(problem);
    else assign(command, fallback);
  };

  // WebKit does not focus a clicked button, so the keys are read from the whole window. The
  // capture phase runs first, so a recorded key never also runs a shortcut or closes the dialog.
  useEffect(() => {
    if (!recording) return;
    const record = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        setRecording(null);
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        setRecording(null);
        return;
      }
      const bare = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      if (bare && (event.key === 'Backspace' || event.key === 'Delete')) {
        setDraft((current) => ({ ...current, [recording]: null }));
        setMessage(null);
        setRecording(null);
        return;
      }
      const pressed = comboFromEvent(event);
      if (!pressed) return;
      const problem = describeBindingCheck(checkBinding(draft, recording, pressed));
      if (problem) {
        setMessage(problem);
        return;
      }
      setDraft((current) => ({ ...current, [recording]: pressed }));
      setMessage(null);
      setRecording(null);
    };
    window.addEventListener('keydown', record, true);
    return () => window.removeEventListener('keydown', record, true);
  }, [recording, draft]);

  return (
    <ModalDialog
      title="キーボードショートカット"
      submitLabel="保存する"
      canSubmit={recording === null}
      error={message}
      onSubmit={() => {
        onSave(draft);
        onClose();
      }}
      onClose={onClose}
    >
      <p className="field-hint">
        キーの欄を押してから、新しいキーを押します。Esc で取り消し、⌫ でキーを外します。
        {'⌘ を付けないキーは、文字を入力している間は働きません。Esc は「閉じる」に固定です。'}
      </p>
      <div className="button-row">
        <button
          type="button"
          className="link"
          onClick={() => {
            setDraft(DEFAULT_SHORTCUTS);
            setMessage(null);
            setRecording(null);
          }}
        >
          すべて既定に戻す
        </button>
      </div>
      {GROUPS.map((group) => (
        <section key={group} className="shortcut-group">
          <h3 className="section-title">{group}</h3>
          <ul className="shortcut-list">
            {SHORTCUT_DEFINITIONS.filter((definition) => definition.group === group).map(
              ({ command, label }) => (
                <ShortcutRow
                  key={command}
                  label={label}
                  value={draft[command]}
                  recording={recording === command}
                  isDefault={isDefaultBinding(draft, command)}
                  autoFocus={command === SHORTCUT_DEFINITIONS[0]?.command}
                  onRecord={() => {
                    setRecording(command);
                    setMessage(null);
                  }}
                  onStop={() => setRecording(null)}
                  onClear={() => assign(command, null)}
                  onReset={() => reset(command)}
                />
              ),
            )}
          </ul>
        </section>
      ))}
    </ModalDialog>
  );
};
