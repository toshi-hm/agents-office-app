export const COMMON_PROMPT_LIMIT = 20_000;

export type OfficeSettings = Readonly<{
  /** Instructions put in front of every task given to a CLI. Empty means none. */
  commonPrompt: string;
}>;
