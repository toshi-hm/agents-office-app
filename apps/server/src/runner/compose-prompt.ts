/**
 * The prompt a CLI receives: who the agent is and how the office works, then the office-wide
 * instructions, then the request itself.
 */
export const composePrompt = (guide: string, commonPrompt: string, request: string): string => {
  const parts = [
    guide,
    commonPrompt ? `【共通の指示】\n${commonPrompt}` : '',
  ].filter(Boolean);
  return parts.length ? [...parts, `【依頼内容】\n${request}`].join('\n\n') : request;
};
