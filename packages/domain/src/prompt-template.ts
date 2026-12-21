import type { RelayStep } from './types/inputs.ts';

export type PromptTemplate = {
  id: string;
  name: string;
  prompt: string;
  agentId: string | null;
  relay: readonly RelayStep[];
};
export type TemplateInput = Pick<PromptTemplate, 'name' | 'prompt'> & {
  agentId?: string | null;
  relay?: readonly RelayStep[];
};

const variable = /\{\{([^{}\r\n]+)\}\}/g;

export const templateVariables = (prompt: string, relay: readonly RelayStep[] = []): string[] => [
  ...new Set(
    [prompt, ...relay.map((step) => step.prompt)]
      .flatMap((text) => Array.from(text.matchAll(variable), (match) => match[1]!.trim()))
      .filter(Boolean),
  ),
];

export const fillTemplate = (prompt: string, values: ReadonlyMap<string, string>) =>
  prompt.replace(variable, (token, key: string) => values.get(key.trim()) ?? token);

export const fillRelaySteps = (
  relay: readonly RelayStep[],
  values: ReadonlyMap<string, string>,
): RelayStep[] =>
  relay.map(({ agentId, prompt }) => ({ agentId, prompt: fillTemplate(prompt, values) }));
