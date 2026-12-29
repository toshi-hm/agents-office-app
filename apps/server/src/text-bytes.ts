export const byteLength = (text: string): number => Buffer.byteLength(text, 'utf8');

/** The start of `text` within `limit` bytes, without splitting a character. */
export const headBytes = (text: string, limit: number): string => {
  if (byteLength(text) <= limit) return text;
  if (limit <= 0) return '';
  const bytes = Buffer.from(text, 'utf8');
  let end = limit;
  while ((bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString('utf8');
};

/** The end of `text` within `limit` bytes, without splitting a character. */
export const tailBytes = (text: string, limit: number): string => {
  if (byteLength(text) <= limit) return text;
  if (limit <= 0) return '';
  return Buffer.from(text, 'utf8')
    .subarray(-limit)
    .toString('utf8')
    .replace(/^\uFFFD+/, '');
};
