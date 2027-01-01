import { useCallback, useSyncExternalStore } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { DraftKey, QuickDraft } from '../../domain/task/quick-draft.ts';
import type { DraftStore } from '../store/draft-store.ts';

const subscribeToNothing = () => () => {};

/** A `useState` whose value lives in the store; undefined without one. */
export const useKeptDraft = (
  store: DraftStore | undefined,
  key: DraftKey,
): readonly [QuickDraft, Dispatch<SetStateAction<QuickDraft>>] | undefined => {
  const read = () => store?.get(key);
  const draft = useSyncExternalStore(store?.subscribe ?? subscribeToNothing, read, read);
  const setDraft = useCallback(
    (update: SetStateAction<QuickDraft>) => store?.set(key, update),
    [store, key],
  );
  return draft && [draft, setDraft];
};
