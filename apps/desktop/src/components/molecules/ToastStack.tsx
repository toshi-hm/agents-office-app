import type { Toast } from '../../domain/shell/toast.ts';

/** Clicking a toast dismisses it and, when it names a request or an agent, goes there. */
export const ToastStack = ({
  toasts,
  onOpen,
  onDismiss,
}: {
  toasts: readonly Toast[];
  onOpen: (toast: Toast) => void;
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
          onOpen(toast);
          onDismiss(toast.id);
        }}
      >
        <strong>{toast.title}</strong>
        {toast.body && <span>{toast.body}</span>}
      </button>
    ))}
  </div>
);
