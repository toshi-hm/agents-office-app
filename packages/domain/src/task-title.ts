/** The longest title a task gets from its prompt, in characters (code points). */
export const TITLE_LIMIT = 40;

/**
 * A task's title from its prompt: the first non-blank line, cut to {@link TITLE_LIMIT}
 * characters with "…" when longer. Counts code points, so an emoji is never split in half.
 * Shared by the request form and relay steps made by the server (#157).
 */
export const deriveTaskTitle = (prompt: string): string => {
  const firstLine =
    prompt
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? '';
  const characters = [...firstLine];
  return characters.length > TITLE_LIMIT
    ? `${characters.slice(0, TITLE_LIMIT - 1).join('')}…`
    : firstLine;
};
