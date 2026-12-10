import type { ReactNode } from 'react';

/** Places the voice button in a form; what is said goes to `onText`. */
export type VoiceSlot = (onText: (text: string) => void) => ReactNode;
