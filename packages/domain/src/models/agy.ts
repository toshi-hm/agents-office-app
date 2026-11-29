import type { ReasoningEffort } from '../types/agent.ts';

const LEVELS: readonly ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh'];
const UP_TO_HIGH = LEVELS.slice(0, 3);

/**
 * Efforts `agy --effort` accepts per base model name (agy 1.5.18).
 * An empty list means the model rejects the flag.
 */
export const AGY_MODEL_EFFORTS: Readonly<Record<string, readonly ReasoningEffort[]>> = {
  'gemini-4-neon': LEVELS,
  'gemini-4-carbon': UP_TO_HIGH,
  'gemini-4-argon': UP_TO_HIGH,
  'gemini-4-hydrogen': LEVELS,
  'gemini-pro-orchestrator-neon': [],
  'gemini-pro-orchestrator': [],
  'gemini-pro-orchestrator-argon': [],
  'gemini-3.8-flash': UP_TO_HIGH,
  'claude-opus-5-5': UP_TO_HIGH,
  'claude-sonnet-5-5': UP_TO_HIGH,
  'gpt-oss-120b': ['medium'],
};

export type AgySettings = Readonly<{
  model: string;
  /** `null` means `--effort` must be omitted. */
  effort: ReasoningEffort | null;
}>;

/**
 * agy exits with an error when the effort in a model name (`…-high`) differs from `--effort`,
 * or when the model lacks that level. The chosen effort wins, lowered to what the model offers.
 */
export const resolveAgySettings = (model: string, effort: ReasoningEffort): AgySettings => {
  // The CLI's default model is unknown here, and not every model offers xhigh.
  if (!model) return { model, effort: effort === 'xhigh' ? 'high' : effort };
  const base = model.replace(/-(low|medium|high|xhigh)$/, '');
  const supported = Object.hasOwn(AGY_MODEL_EFFORTS, base) ? AGY_MODEL_EFFORTS[base] : undefined;
  if (!supported) return { model, effort: null };
  const rank = LEVELS.indexOf(effort);
  const closest = supported.filter((level) => LEVELS.indexOf(level) <= rank).at(-1);
  return { model: base, effort: closest ?? supported[0] ?? null };
};
