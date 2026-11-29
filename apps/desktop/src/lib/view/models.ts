import type { Agent, ProviderKind } from '@agents-office-app/domain';

export type ModelOption = Readonly<{
  /** Passed to the CLI as is. An empty string lets the CLI use its default. */
  value: string;
  label: string;
}>;

const DEFAULT_OPTION: ModelOption = { value: '', label: '既定（指定なし）' };

/**
 * Models selectable per provider, as of 2026-11-28.
 * - claude: Claude 5 family model IDs
 * - codex: listed entries of `~/.codex/models_cache.json` (codex-cli 0.171.0)
 * - agy: base names from `agy models` (agy 1.5.18); the effort field picks the variant
 */
export const PROVIDER_MODELS: Readonly<Record<ProviderKind, readonly ModelOption[]>> = {
  claude: [
    { value: 'claude-fable-5-2', label: 'Fable 5.2' },
    { value: 'claude-opus-5-5', label: 'Opus 5.5' },
    { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
    { value: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  ],
  codex: [
    { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
    { value: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
    { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
    { value: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
    { value: 'gpt-6-astra', label: 'GPT-6 Astra' },
    { value: 'gpt-6-sol', label: 'GPT-6 Sol' },
    { value: 'gpt-6-luna', label: 'GPT-6 Luna' },
    { value: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
    { value: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' },
    { value: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
  ],
  agy: [
    { value: 'gemini-4-neon', label: 'Gemini 4 Neon' },
    { value: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
    { value: 'gemini-4-argon', label: 'Gemini 4 Argon' },
    { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    { value: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
    { value: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
    { value: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' },
    { value: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { value: 'gpt-oss-120b', label: 'GPT-OSS 120B' },
  ],
  demo: [],
};

/** Preselected for a new agent and after switching provider. */
export const DEFAULT_MODELS: Readonly<Record<ProviderKind, string>> = {
  claude: 'claude-opus-5-5',
  codex: 'gpt-6.1-terra',
  agy: 'gemini-4-neon',
  demo: '',
};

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
