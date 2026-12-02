import type { TextareaHTMLAttributes } from 'react';
import { FieldGroup } from './FieldGroup.tsx';

type TextAreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'>;

export const TextAreaField = ({
  label,
  onChange,
  ...textarea
}: TextAreaProps & {
  label: string;
  onChange: (value: string) => void;
  'data-autofocus'?: boolean;
}) => (
  <FieldGroup label={label}>
    <textarea {...textarea} onChange={(event) => onChange(event.currentTarget.value)} />
  </FieldGroup>
);
