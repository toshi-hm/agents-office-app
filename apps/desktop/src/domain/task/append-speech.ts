/** Adds spoken words on a line of their own, keeping what is already typed. */
export const appendSpeech = (current: string, spoken: string): string =>
  current.trim() ? `${current.trimEnd()}\n${spoken}` : spoken;

/** Where `spoken` was put on a line of its own, when something was typed after it since. */
const findSpeech = (current: string, spoken: string): number => {
  for (let at = current.lastIndexOf(spoken); at >= 0; at = current.lastIndexOf(spoken, at - 1)) {
    if (at === 0 || current[at - 1] === '\n') return at;
  }
  return -1;
};

/**
 * Swaps the words heard so far (`previous`, put in by the last call) for what is heard now, so the
 * field follows the speech as it is read again and corrected. Typed text stays where it is, also
 * when it was typed right after those words (#215).
 */
export const replaceSpeech = (current: string, previous: string, spoken: string): string => {
  if (!previous) return spoken ? appendSpeech(current, spoken) : current;
  if (current.endsWith(previous)) {
    const base = current.slice(0, -previous.length);
    return spoken ? appendSpeech(base, spoken) : base;
  }
  const at = findSpeech(current, previous);
  if (at < 0) return spoken ? appendSpeech(current, spoken) : current;
  return current.slice(0, at) + spoken + current.slice(at + previous.length);
};
