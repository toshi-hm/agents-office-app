import type { ProviderKind } from '@agents-office-app/domain';

/** Messages meaning "this model cannot be used now", as opposed to the task itself failing. */
const UNAVAILABLE: readonly RegExp[] = [
  /usage limit/i,
  /rate[ _-]?limit/i,
  /hit your [\w -]{0,30}limit/i,
  /(session|weekly|daily|spending) limit/i,
  /quota/i,
  /resource[ _]?exhausted/i,
  /overloaded/i,
  /too many requests/i,
  /\b(429|529)\b/,
  /insufficient (credit|quota|balance)|credit balance/i,
  /model[^\n]{0,80}(not (found|available|supported)|does not exist|unavailable|is invalid|may not exist)/i,
  /(unknown|invalid|unsupported) model/i,
  /issue with the selected model/i,
  /not (logged|signed) in|please (run )?[^\n]{0,20}log ?in/i,
  /executable not found/i,
];

/**
 * `error` is what a failed run reported about itself. codex mixes the output of the commands it ran
 * into stderr, so only its own error lines count there.
 */
export const isModelUnavailable = (provider: ProviderKind, error: string): boolean => {
  if (provider === 'demo') return false;
  const relevant =
    provider === 'codex'
      ? error
          .split('\n')
          .filter((line) => /^\s*(error|stream error|executable|could not start)\b/i.test(line))
          .join('\n')
      : error;
  return UNAVAILABLE.some((pattern) => pattern.test(relevant));
};
