import type { Toast } from '../../domain/shell/toast.ts';

/** Clicking a toast dismisses it and, when it names an agent, selects that agent. */
export const ToastStack = ({
  toasts,
  onSelectAgent,
  onDismiss,
}: {
  toasts: readonly Toast[];
  onSelectAgent: (agentId: string) => void;
  onDismiss: (id: number) => void;
}) => (
  <div className="toasts" aria-live="polite">
    {toasts.map((toast) => (
      <button
        key={toast.id}
        type="button"
        className="toast"
        data-tone={toast.tone}
        onClick={() => {
          if (toast.agentId) onSelectAgent(toast.agentId);
          onDismiss(toast.id);
        }}
      >
        <strong>{toast.title}</strong>
        {toast.body && <span>{toast.body}</span>}
      </button>
    ))}
  </div>
);
