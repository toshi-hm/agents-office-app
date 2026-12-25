import type { ReactNode } from 'react';

/**
 * Places the attach button and chips in a form. `onChange` gets an update of the attached paths;
 * `folders` are where the CLI works, to warn about files outside them. `onSaving` tells while pasted
 * files are being saved, so that the form is not sent without them.
 */
export type AttachmentSlot = (
  paths: readonly string[],
  onChange: (update: (current: readonly string[]) => readonly string[]) => void,
  folders: readonly string[],
  onSaving?: (saving: boolean) => void,
) => ReactNode;
