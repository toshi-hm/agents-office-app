import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** Copies text to the clipboard and briefly confirms. */
export const CopyButton = ({
  text,
  label = '発言をコピー',
}: {
  text: string;
  label?: string;
}) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="chat__copy"
      aria-label={copied ? 'コピーしました' : label}
      title={copied ? 'コピーしました' : 'コピー'}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
    </button>
  );
};
