import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

const DISARM_AFTER_MS = 3500;

/** Two-step button instead of a blocking browser dialog. */
export const ConfirmButton = ({
  children,
  confirmLabel,
  onConfirm,
  disabled = false,
  className = 'button button--danger-quiet',
  title,
}: {
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
  title?: string;
}) => {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), DISARM_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className={armed ? 'button button--danger' : className}
      disabled={disabled}
      title={title}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) onConfirm();
        setArmed(!armed);
      }}
    >
      {armed ? confirmLabel : children}
    </button>
  );
};
