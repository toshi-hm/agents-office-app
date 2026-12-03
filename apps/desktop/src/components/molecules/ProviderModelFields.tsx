import { PROVIDER_LABELS } from '@agents-office-app/domain';
import type { Agent, ProviderKind, ReasoningEffort } from '@agents-office-app/domain';
import { getModelOptions } from '../../domain/agent/provider-models.ts';
import { EFFORTS, EFFORT_LABELS, PROVIDERS } from '../../domain/agent/provider-options.ts';
import { SelectField } from '../atoms/SelectField.tsx';

export const ProviderModelFields = ({
  provider,
  model,
  effort,
  agent,
  onProvider,
  onModel,
  onEffort,
}: {
  provider: ProviderKind;
  model: string;
  effort: ReasoningEffort;
  /** Its saved model stays selectable while its provider is chosen. */
  agent: Agent | undefined;
  onProvider: (value: ProviderKind) => void;
  onModel: (value: string) => void;
  onEffort: (value: ReasoningEffort) => void;
}) => {
  const savedModel = agent?.provider === provider ? agent.model : '';
  return (
    <div className="field-grid">
      <SelectField
        label="プロバイダ"
        value={provider}
        onChange={(value) => onProvider(value as ProviderKind)}
      >
        {PROVIDERS.map((value) => (
          <option key={value} value={value}>
            {PROVIDER_LABELS[value]}
          </option>
        ))}
      </SelectField>
      <SelectField label="モデル" value={model} onChange={onModel}>
        {getModelOptions(provider, model, savedModel).map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <SelectField
        label="思考の深さ"
        value={effort}
        onChange={(value) => onEffort(value as ReasoningEffort)}
      >
        {EFFORTS.map((value) => (
          <option key={value} value={value}>
            {EFFORT_LABELS[value]}
          </option>
        ))}
      </SelectField>
    </div>
  );
};
