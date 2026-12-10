import type { ReactNode } from 'react';

/**
 * Places the voice button in a form; what is said goes to `onText`. `onActive` tells when words are
 * still on their way, so the form is not sent without them.
 */
export type VoiceSlot = (
  onText: (text: string) => void,
  onActive?: (active: boolean) => void,
) => ReactNode;
