export type PromptTemplate = { id: string; name: string; prompt: string; agentId: string | null };
export type TemplateInput = Pick<PromptTemplate, 'name' | 'prompt'> & { agentId?: string | null };

const variable = /\{\{([^{}\r\n]+)\}\}/g;

export const templateVariables = (prompt: string) => [
  ...new Set(Array.from(prompt.matchAll(variable), (match) => match[1]!.trim()).filter(Boolean)),
];

export const fillTemplate = (prompt: string, values: ReadonlyMap<string, string>) =>
  prompt.replace(variable, (token, key: string) => values.get(key.trim()) ?? token);
