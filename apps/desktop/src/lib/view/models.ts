import { DEFAULT_MODELS, PROVIDER_MODELS } from '@agents-office-app/domain';
import type { Agent, ModelOption, ProviderKind } from '@agents-office-app/domain';

export { DEFAULT_MODELS, PROVIDER_MODELS };

const DEFAULT_OPTION: ModelOption = { value: '', label: '既定（指定なし）' };

/** A model name belongs to one provider. The agent's saved choice wins for its own provider. */
export const getModelForProvider = (provider: ProviderKind, agent: Agent | undefined): string =>
  agent?.provider === provider ? agent.model : DEFAULT_MODELS[provider];

/**
 * Dropdown entries for a provider. Models outside the catalogue that are passed in (the current
 * and the saved one) stay selectable, so a form never loses them.
 */
export const getModelOptions = (
  provider: ProviderKind,
  ...kept: readonly string[]
): readonly ModelOption[] => {
  const options = [DEFAULT_OPTION, ...PROVIDER_MODELS[provider]];
  const unlisted = [...new Set(kept)].filter(
    (model) => !options.some((option) => option.value === model),
  );
  return [...options, ...unlisted.map((value) => ({ value, label: `${value}（一覧外）` }))];
};
