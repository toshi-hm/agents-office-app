import type { ReactNode } from 'react';
import { FieldGroup } from './FieldGroup.tsx';

export const SelectField = ({
  label,
  value,
  onChange,
  disabled = false,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** `<option>` or `<optgroup>` elements. */
  children: ReactNode;
}) => (
  <FieldGroup label={label}>
    <select
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      {children}
    </select>
  </FieldGroup>
);
