import {
  EMPTY_QUICK_DRAFT,
  isDraftUnsent,
  type DraftKey,
  type QuickDraft,
} from '../../domain/task/quick-draft.ts';

/** Holds what is written but not sent, so it outlasts the form it was written in (#279). */
export const createDraftStore = () => {
  const drafts = new Map<DraftKey, QuickDraft>();
  const listeners = new Set<() => void>();
  const get = (key: DraftKey): QuickDraft => drafts.get(key) ?? EMPTY_QUICK_DRAFT;
  return {
    get,
    /** An update runs against the latest draft, even when its form is gone by then. */
    set: (key: DraftKey, update: QuickDraft | ((current: QuickDraft) => QuickDraft)) => {
      drafts.set(key, typeof update === 'function' ? update(get(key)) : update);
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    unsentKeys: (): readonly DraftKey[] =>
      [...drafts].flatMap(([key, draft]) => (isDraftUnsent(draft) ? [key] : [])),
  };
};

export type DraftStore = ReturnType<typeof createDraftStore>;
