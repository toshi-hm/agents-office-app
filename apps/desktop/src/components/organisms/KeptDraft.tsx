import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { useKeptDraft } from '../../application/hooks/useKeptDraft.ts';
import type { DraftStore } from '../../application/store/draft-store.ts';
import type { DraftKey } from '../../domain/task/quick-draft.ts';
import type { QuickDraftState } from '../molecules/quick-draft.ts';

/** Without a store, as in tests of a single form, each form holds its own draft. */
export const DraftsContext = createContext<DraftStore | undefined>(undefined);

/**
 * Hands a form the draft kept for it while another agent or the mini office is shown (#255, #279).
 * Its own component, so typing redraws the form and not what is around it.
 */
export const KeptDraft = ({
  id,
  children,
}: {
  id: DraftKey;
  children: (draft: QuickDraftState | undefined) => ReactNode;
}) => children(useKeptDraft(useContext(DraftsContext), id));
