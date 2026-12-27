/** The longest title a task gets from its prompt, in characters (code points). */
export const TITLE_LIMIT = 40;

/** Cuts `text` to `limit` characters with "…" when longer, never splitting an emoji in half. */
export const truncateText = (text: string, limit: number): string => {
  const characters = [...text];
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : text;
};

/** The end of `text`, up to `limit` UTF-16 units, never starting with half an emoji (#214). */
export const tailText = (text: string, limit: number): string =>
  text.length > limit ? text.slice(-limit).replace(/^[\uDC00-\uDFFF]/, '') : text;

/**
 * A task's title from its prompt: the first non-blank line, cut to {@link TITLE_LIMIT}
 * characters. Shared by the request form and relay steps made by the server (#157).
 */
export const deriveTaskTitle = (prompt: string): string => {
  const firstLine =
    prompt
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? '';
  return truncateText(firstLine, TITLE_LIMIT);
};
