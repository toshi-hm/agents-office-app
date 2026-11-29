import type { AgentRole, ProviderKind } from '../types/agent.ts';

export type ModelChoice = Readonly<{ provider: ProviderKind; model: string }>;
export type ModelTier = 'high' | 'standard';

/** One model per vendor for each tier, in the order they are tried. */
export const TIER_MODELS: Readonly<Record<ModelTier, readonly ModelChoice[]>> = {
  high: [
    { provider: 'claude', model: 'claude-opus-5-5' },
    { provider: 'codex', model: 'gpt-6.2-astra' },
    { provider: 'agy', model: 'gemini-4-neon' },
  ],
  standard: [
    { provider: 'claude', model: 'claude-sonnet-5-5' },
    { provider: 'codex', model: 'gpt-6.2-sol' },
    { provider: 'agy', model: 'gemini-4-carbon' },
  ],
};

export const getRoleTier = (role: AgentRole): ModelTier =>
  role === 'employee' ? 'standard' : 'high';

/**
 * The model to continue with after `tried` turned out to be unavailable. Usage limits usually
 * cover a whole vendor, so untried vendors come first (same tier, then the other tier).
 */
export const getNextFallback = (
  role: AgentRole,
  tried: readonly ModelChoice[],
): ModelChoice | null => {
  const tier = getRoleTier(role);
  const ordered = [...TIER_MODELS[tier], ...TIER_MODELS[tier === 'high' ? 'standard' : 'high']];
  const untried = ordered.filter(
    (choice) => !tried.some((t) => t.provider === choice.provider && t.model === choice.model),
  );
  const freshVendor = untried.find((choice) => !tried.some((t) => t.provider === choice.provider));
  return freshVendor ?? untried[0] ?? null;
};
