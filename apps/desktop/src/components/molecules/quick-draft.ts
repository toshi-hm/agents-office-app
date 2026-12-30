import type { Dispatch, SetStateAction } from 'react';
import type { RelayStep } from '@agents-office-app/domain';

/** What is written in a quick request form before it is sent. */
export type QuickDraft = Readonly<{
  prompt: string;
  relay: readonly RelayStep[];
  projectId: string;
  attached: readonly string[];
}>;

export type QuickDraftState = readonly [QuickDraft, Dispatch<SetStateAction<QuickDraft>>];

export const EMPTY_QUICK_DRAFT: QuickDraft = {
  prompt: '',
  relay: [],
  projectId: '',
  attached: [],
};
