import type { Agent, Task } from '@agents-office-app/domain';
import { useId, useMemo, useRef, useState } from 'react';
import { useAutoFocus } from '../../application/hooks/useAutoFocus.ts';
import { buildPaletteItems, filterPaletteItems } from '../../domain/shell/command-palette.ts';
import type { PaletteItem } from '../../domain/shell/command-palette.ts';
import { formatCombo } from '../../domain/shell/shortcuts.ts';
import type { ShortcutBindings } from '../../domain/shell/shortcuts.ts';
import { trapTabFocus } from '../../infrastructure/dom/focus-trap.ts';

// shortcut: only the first matches are drawn; add virtual scrolling if people keep thousands of tasks.
const MAX_SHOWN = 60;

const KIND_LABELS: Readonly<Record<PaletteItem['kind'], string>> = {
  command: '操作',
  agent: '社員',
  task: '仕事',
};

const keyOf = (item: PaletteItem) => `${item.kind}:${item.id}`;

/** One input that finds a command, an agent or a task. Escape is handled by the app. */
export const CommandPalette = ({
  agents,
  tasks,
  bindings,
  onRun,
}: {
  agents: readonly Agent[];
  tasks: readonly Task[];
  bindings: ShortcutBindings;
  onRun: (item: PaletteItem) => void;
}) => {
  const listId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useAutoFocus(panel);
  const [query, setQuery] = useState('');
  /** The highlighted item itself: new tasks push the others down the list (#257). */
  const [active, setActive] = useState<string | null>(null);
  const items = useMemo(() => buildPaletteItems(agents, tasks), [agents, tasks]);
  const shown = useMemo(() => filterPaletteItems(items, query).slice(0, MAX_SHOWN), [items, query]);
  const found = shown.findIndex((item) => keyOf(item) === active);
  const current = found >= 0 ? found : shown.length ? 0 : -1;

  const move = (step: 1 | -1) => {
    if (shown.length === 0) return;
    const next = (current + step + shown.length) % shown.length;
    setActive(keyOf(shown[next]!));
    document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <div className="modal">
      <div
        ref={panel}
        className="modal__panel palette"
        role="dialog"
        aria-modal="true"
        aria-label="コマンドパレット"
        onKeyDown={(event) => trapTabFocus(event, panel.current)}
      >
        <input
          className="palette__input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
          placeholder="操作・社員・仕事を検索"
          value={query}
          data-autofocus
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(null);
            // The first match is the one Enter runs, so it must be in view.
            list.current?.scrollTo({ top: 0 });
          }}
          onKeyDown={(event) => {
            // Enter and arrows confirm a Japanese conversion while the IME is composing.
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              move(event.key === 'ArrowDown' ? 1 : -1);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              const item = shown[current];
              if (item) onRun(item);
            }
          }}
        />
        <ul ref={list} id={listId} className="palette__list" role="listbox" aria-label="候補">
          {shown.map((item, index) => (
            <li
              key={keyOf(item)}
              id={`${listId}-${index}`}
              className="palette__item"
              role="option"
              aria-selected={index === current}
              onMouseMove={() => setActive(keyOf(item))}
              onClick={() => onRun(item)}
            >
              <span className="palette__kind">{KIND_LABELS[item.kind]}</span>
              <span className="palette__label">{item.label}</span>
              <span className="palette__detail">{item.detail}</span>
              {item.kind === 'command' && bindings[item.id] && (
                <kbd className="palette__key">{formatCombo(bindings[item.id])}</kbd>
              )}
            </li>
          ))}
          {shown.length === 0 && <li className="palette__empty">見つかりません</li>}
        </ul>
      </div>
    </div>
  );
};
