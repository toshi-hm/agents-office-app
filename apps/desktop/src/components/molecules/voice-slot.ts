import type { ReactNode } from 'react';

/**
 * Places the voice button in a form. `onText` gets the words heard so far, again and again while
 * someone speaks, and `previous` is what it got last time in this recording, to be replaced.
 * `onActive` tells when words are still on their way, so the form is not sent without them.
 */
export type VoiceSlot = (
  onText: (text: string, previous: string) => void,
  onActive?: (active: boolean) => void,
) => ReactNode;
