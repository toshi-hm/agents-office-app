/** Turns thrown values (including plain-string Tauri errors) into readable text. */
export const describeError = (error: unknown): string => {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return '不明なエラーが発生しました';
};
