import type { ReactNode } from 'react';

/** A captioned form control; the wrapping label names it. */
export const FieldGroup = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="field">
    <span>{label}</span>
    {children}
  </label>
);
