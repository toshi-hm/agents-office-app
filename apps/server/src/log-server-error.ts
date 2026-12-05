/** Log the failure location without logging exception messages or other thrown values. */
export const logServerError = (context: string, error: unknown): void => {
  const timestamp = new Date().toISOString();
  const log = (line: string) => console.error(`${timestamp} ${line}`);
  if (!(error instanceof Error)) {
    log(`${context} (non-Error thrown)`);
    return;
  }

  const name = error.name || 'Error';
  log(`${context} (${name.split(/[\r\n]/, 1)[0]})`);
  // The message can span several lines, including lines that resemble stack frames.
  const header = Error.prototype.toString.call(error);
  const stack = error.stack;
  if (!stack?.startsWith(`${header}\n`)) return;
  for (const frame of stack.slice(header.length + 1).split('\n')) {
    if (/^\s+at /.test(frame)) log(frame);
  }
};
