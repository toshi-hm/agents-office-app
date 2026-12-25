export const ModalFooter = ({
  submitLabel,
  canSubmit,
  busy,
  onClose,
}: {
  submitLabel: string;
  canSubmit: boolean;
  busy: boolean;
  onClose: () => void;
}) => (
  <footer className="modal__footer">
    <button type="button" className="button" disabled={busy} onClick={onClose}>
      キャンセル
    </button>
    <button type="submit" className="button button--primary" disabled={!canSubmit}>
      {submitLabel}
      <kbd>⌘↵</kbd>
    </button>
  </footer>
);
