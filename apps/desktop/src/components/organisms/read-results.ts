import { createContext } from 'react';
import type { useReadResults } from '../../application/hooks/useReadResults.ts';

/** Which results are unread, for the task list to show and the conversation to clear. */
export const ReadResultsContext = createContext<ReturnType<typeof useReadResults>>({
  unreadIds: new Set(),
  covered: false,
  markRead: () => {},
  markAllRead: () => {},
});
