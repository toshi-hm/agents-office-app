import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { ExecutionLog } from '@agents-office-app/domain';
import { IconButton } from '../atoms/IconButton.tsx';
import { LogContent } from '../molecules/LogContent.tsx';

/** The same output in a wide reading view. */
export const LogDialog = ({
  logs,
  onClose,
}: {
  logs: readonly ExecutionLog[];
  onClose: () => void;
}) => {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="log-dialog"
      aria-label="実行ログ（拡大表示）"
      onClose={onClose}
      // The app's own Escape shortcut would also clear the selection behind the dialog.
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation();
      }}
    >
      <header className="log-dialog__header">
        <h2>実行ログ</h2>
        <IconButton aria-label="閉じる" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </IconButton>
      </header>
      <div className="log-dialog__body">
        <LogContent logs={logs} />
      </div>
    </dialog>
  );
};
