import type { ReactNode } from 'react';

/**
 * Places the attach button and chips in a form. `onChange` gets an update of the attached paths;
 * `folders` are where the CLI works, to warn about files outside them.
 */
export type AttachmentSlot = (
  paths: readonly string[],
  onChange: (update: (current: readonly string[]) => readonly string[]) => void,
  folders: readonly string[],
) => ReactNode;
