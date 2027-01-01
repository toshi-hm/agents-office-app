import type { Dispatch, SetStateAction } from 'react';
import type { QuickDraft } from '../../domain/task/quick-draft.ts';

export type QuickDraftState = readonly [QuickDraft, Dispatch<SetStateAction<QuickDraft>>];
