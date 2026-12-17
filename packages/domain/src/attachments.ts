/** The heading of the list of attached files that the app puts at the end of a request. */
export const ATTACHMENTS_HEADING = '添付ファイル:';

const marker = `\n\n${ATTACHMENTS_HEADING}\n`;
const ITEM = '- ';

/**
 * The request with each path in its trailing list of attached files passed through `map`.
 * A request without such a list, or whose last part is not one, is left as it is.
 */
export const mapAttachmentPaths = (prompt: string, map: (path: string) => string): string => {
  const at = prompt.lastIndexOf(marker);
  if (at < 0) return prompt;
  const head = prompt.slice(0, at + marker.length);
  const lines = prompt.slice(at + marker.length).split('\n');
  if (!lines.every((line) => line.startsWith(ITEM) && line.length > ITEM.length)) return prompt;
  return head + lines.map((line) => ITEM + map(line.slice(ITEM.length))).join('\n');
};
