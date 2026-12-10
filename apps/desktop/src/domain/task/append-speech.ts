/** Adds spoken words on a line of their own, keeping what is already typed. */
export const appendSpeech = (current: string, spoken: string): string =>
  current.trim() ? `${current.trimEnd()}\n${spoken}` : spoken;
