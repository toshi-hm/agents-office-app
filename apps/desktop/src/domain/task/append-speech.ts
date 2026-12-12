/** Adds spoken words on a line of their own, keeping what is already typed. */
export const appendSpeech = (current: string, spoken: string): string =>
  current.trim() ? `${current.trimEnd()}\n${spoken}` : spoken;

/**
 * Swaps the words heard so far (`previous`, put in by the last call) for what is heard now, so the
 * field follows the speech as it is read again and corrected. Typed text stays where it is.
 */
export const replaceSpeech = (current: string, previous: string, spoken: string): string => {
  const base =
    previous && current.endsWith(previous) ? current.slice(0, -previous.length) : current;
  return spoken ? appendSpeech(base, spoken) : base;
};
