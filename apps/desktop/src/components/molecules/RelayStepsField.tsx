import { X } from 'lucide-react';
import type { Agent, RelayStep, Team } from '@agents-office-app/domain';
import { IconButton } from '../atoms/IconButton.tsx';
import { TextAreaField } from '../atoms/TextAreaField.tsx';
import { TaskAssigneeField } from './TaskAssigneeField.tsx';

/** The requests to make, in order, once this one has finished; each receives the result before it. */
export const RelayStepsField = ({
  teams,
  agents,
  steps,
  onChange,
}: {
  teams: readonly Team[];
  agents: readonly Agent[];
  steps: readonly RelayStep[];
  onChange: (steps: readonly RelayStep[]) => void;
}) => {
  const update = (index: number, next: Partial<RelayStep>) =>
    onChange(steps.map((step, at) => (at === index ? { ...step, ...next } : step)));
  return (
    <fieldset className="field relay-steps">
      <legend>完了したら次に頼む（前の結果を依頼文の後ろに付けます）</legend>
      {steps.map((step, index) => (
        <div key={index} className="relay-steps__item">
          <div className="relay-steps__head">
            <span>{index + 1}つ目</span>
            <IconButton
              aria-label={`${index + 1}つ目の次の仕事を外す`}
              onClick={() => onChange(steps.filter((_, at) => at !== index))}
            >
              <X size={13} aria-hidden="true" />
            </IconButton>
          </div>
          <TaskAssigneeField
            teams={teams}
            agents={agents}
            value={step.agentId}
            placeholder="社員を選んでください"
            onChange={(agentId) => update(index, { agentId })}
          />
          <TextAreaField
            label="依頼内容"
            rows={3}
            value={step.prompt}
            placeholder="例: 前の結果をもとに記事を書いてください。"
            onChange={(prompt) => update(index, { prompt })}
          />
        </div>
      ))}
      {steps.length < MAX_STEPS && (
        <button
          type="button"
          className="button button--quiet"
          onClick={() => onChange([...steps, { agentId: '', prompt: '' }])}
        >
          ＋ 次に頼む仕事を追加
        </button>
      )}
    </fieldset>
  );
};

/** The server accepts this many. */
const MAX_STEPS = 5;
