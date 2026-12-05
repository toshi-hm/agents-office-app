import { useState } from 'react';
import { defaultLabelMode } from '../scene-labels.ts';
import type { LabelMode } from '../scene-labels.ts';

/** The controlled nameplate mode when given, otherwise the viewer's own choice. */
export const useLabelMode = (
  controlled: LabelMode | undefined,
  onChange: ((mode: LabelMode) => void) | undefined,
) => {
  const [own, setOwn] = useState<LabelMode | null>(null);
  const labelMode = controlled ?? own ?? defaultLabelMode();
  const changeLabelMode = (next: LabelMode) => {
    setOwn(next);
    onChange?.(next);
  };
  return [labelMode, changeLabelMode] as const;
};
