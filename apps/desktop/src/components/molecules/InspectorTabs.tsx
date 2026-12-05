import type { KeyboardEvent } from 'react';
import { MessageSquare, Send, Settings2 } from 'lucide-react';
import type { InspectorTab } from '../../domain/shell/ui-state.ts';

export type { InspectorTab };

const TABS: readonly { id: InspectorTab; label: string; Icon: typeof Send }[] = [
  { id: 'quick', label: 'かんたん依頼', Icon: Send },
  { id: 'conversation', label: '依頼の会話', Icon: MessageSquare },
  { id: 'settings', label: '社員の設定', Icon: Settings2 },
];

export const inspectorTabId = (tab: InspectorTab) => `inspector-tab-${tab}`;
export const inspectorPanelId = (tab: InspectorTab) => `inspector-panel-${tab}`;

/** Switches the agent inspector between asking for work, the conversation and the settings. */
export const InspectorTabs = ({
  tab,
  live,
  onChange,
}: {
  tab: InspectorTab;
  /** Marks the conversation tab while the shown request is still running. */
  live: boolean;
  onChange: (tab: InspectorTab) => void;
}) => {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = TABS.findIndex((item) => item.id === tab);
    const next = TABS[(index + step + TABS.length) % TABS.length]!;
    onChange(next.id);
    document.getElementById(inspectorTabId(next.id))?.focus();
  };
  return (
    <div
      className="segmented segmented--inspector"
      role="tablist"
      aria-label="社員の表示"
      onKeyDown={move}
    >
      {TABS.map(({ id, label, Icon }) => (
        <button
          key={id}
          id={inspectorTabId(id)}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-controls={inspectorPanelId(id)}
          tabIndex={tab === id ? 0 : -1}
          onClick={() => onChange(id)}
        >
          <Icon size={12} aria-hidden="true" />
          {label}
          {id === 'conversation' && live && (
            <span className="segmented__live" aria-label="進行中" />
          )}
        </button>
      ))}
    </div>
  );
};
