/** The prompt a CLI receives: the office-wide instructions, then the task itself. */
export const composePrompt = (commonPrompt: string, taskPrompt: string): string =>
  commonPrompt ? `【共通の指示】\n${commonPrompt}\n\n【依頼内容】\n${taskPrompt}` : taskPrompt;
