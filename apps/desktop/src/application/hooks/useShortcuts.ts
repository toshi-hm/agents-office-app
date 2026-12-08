import { useEffect, useRef } from 'react';
import type { TauriBridge } from '../../domain/ports/desktop-bridge.ts';
import type { TrayAction } from '../../domain/shell/commands.ts';
import { comboFromEvent, matchShortcut, worksInTextFields } from '../../domain/shell/shortcuts.ts';
import type { ShortcutAction, ShortcutBindings } from '../../domain/shell/shortcuts.ts';
import { isEditable, isTextField } from '../../infrastructure/dom/focus-trap.ts';

/** Routes keyboard shortcuts and tray menu items to one command handler. */
export const useShortcuts = (
  bridge: TauriBridge,
  bindings: ShortcutBindings,
  onCommand: (command: ShortcutAction | TrayAction) => void,
): void => {
  // Listeners are registered once and always call the latest handler and keys.
  const command = useRef(onCommand);
  command.current = onCommand;
  const keys = useRef(bindings);
  keys.current = bindings;

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const action = matchShortcut(event, keys.current);
      if (!action) return;
      const field = event.target;
      // Without Cmd a key types or edits text while a field has the focus.
      const pressed = comboFromEvent(event);
      if (action !== 'escape' && pressed && !worksInTextFields(pressed) && isEditable(field))
        return;
      // A native dialog such as the wide log view sits above the office and owns the keys.
      if (action !== 'escape' && document.querySelector('dialog[open]')) return;
      event.preventDefault();
      // Escape first leaves a text field, so a draft is not lost with the selection.
      if (action === 'escape' && isTextField(field) && !field.closest('[role=dialog]')) {
        field.blur();
        return;
      }
      if (!event.repeat) command.current(action);
    };
    window.addEventListener('keydown', handleKey);
    const stopTray = bridge.onTrayAction((action) => command.current(action));
    return () => {
      window.removeEventListener('keydown', handleKey);
      stopTray();
    };
  }, [bridge]);
};
