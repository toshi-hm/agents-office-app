import { createContext, useState } from 'react';
import type { ReactNode } from 'react';
import { EMPTY_QUICK_DRAFT } from '../molecules/quick-draft.ts';
import type { QuickDraft, QuickDraftState } from '../molecules/quick-draft.ts';

export const PresidentDraftContext = createContext<QuickDraftState | undefined>(undefined);

/**
 * Keeps what is written to the president while the overview gives way to an agent (#255). Its own
 * component, so typing redraws the form and not the whole office.
 */
export const PresidentDraftProvider = ({ children }: { children: ReactNode }) => {
  const draft = useState<QuickDraft>(EMPTY_QUICK_DRAFT);
  return <PresidentDraftContext value={draft}>{children}</PresidentDraftContext>;
};
