import { useState } from 'react';
import { X } from 'lucide-react';
import type { Agent, RelayStep, Team } from '@agents-office-app/domain';
import { IconButton } from '../atoms/IconButton.tsx';
import { TextAreaField } from '../atoms/TextAreaField.tsx';
import { TextField } from '../atoms/TextField.tsx';
import { TaskAssigneeField } from './TaskAssigneeField.tsx';

/** The requests to make, in order, once this one has finished; each receives the result before it. */
export const RelayStepsField = ({
  teams,
  agents,
  steps,
  onChange,
  canSaveWorkflow = false,
  onSaveWorkflow,
}: {
  teams: readonly Team[];
  agents: readonly Agent[];
  steps: readonly RelayStep[];
  onChange: (steps: readonly RelayStep[]) => void;
  /** Whether the enclosing request is complete enough to save with this relay as a template. */
  canSaveWorkflow?: boolean;
  /** Saves the current request and its relay steps as a reusable template. */
  onSaveWorkflow?: (name: string) => Promise<void>;
}) => {
  const [savingOpen, setSavingOpen] = useState(false);
  const [workflowName, setWorkflowName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const update = (index: number, next: Partial<RelayStep>) =>
    onChange(steps.map((step, at) => (at === index ? { ...step, ...next } : step)));
  const saveWorkflow = async () => {
    if (!onSaveWorkflow || !workflowName.trim() || !canSaveWorkflow || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await onSaveWorkflow(workflowName.trim());
      setWorkflowName('');
      setSavingOpen(false);
      setSavedNotice(true);
    } catch {
      setSaveError('テンプレートを保存できませんでした。もう一度お試しください。');
    } finally {
      setSaving(false);
    }
  };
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
            // Without this the browser shows the first employee in place of a deleted one.
            value={agents.some(({ id }) => id === step.agentId) ? step.agentId : ''}
            placeholder={step.agentId ? '選び直してください' : '社員を選んでください'}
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
      <div className="button-row">
        {steps.length < MAX_STEPS && (
          <button
            type="button"
            className="button button--quiet"
            onClick={() => {
              setSavedNotice(false);
              onChange([...steps, { agentId: '', prompt: '' }]);
            }}
          >
            ＋ 次に頼む仕事を追加
          </button>
        )}
        {onSaveWorkflow && steps.length > 0 && !savingOpen && (
          <button
            type="button"
            className="button button--quiet"
            disabled={!canSaveWorkflow || saving}
            onClick={() => {
              setSavingOpen(true);
              setSaveError('');
              setSavedNotice(false);
            }}
          >
            リレーごと保存
          </button>
        )}
      </div>
      {onSaveWorkflow && steps.length > 0 && savingOpen && (
        <div
          className="relay-steps__item"
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.stopPropagation();
              if (event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing)
                event.preventDefault();
            }
          }}
        >
          <TextField
            label="テンプレート名"
            placeholder="例: 調査 → 執筆 → レビュー"
            value={workflowName}
            onChange={setWorkflowName}
          />
          {saveError && (
            <p role="alert" className="notice notice--error">
              {saveError}
            </p>
          )}
          <div className="button-row">
            <button
              type="button"
              className="button"
              disabled={saving || !workflowName.trim() || !canSaveWorkflow}
              onClick={() => void saveWorkflow()}
            >
              {saving ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              className="link"
              disabled={saving}
              onClick={() => {
                setSavingOpen(false);
                setSaveError('');
              }}
            >
              キャンセル
            </button>
          </div>
        </div>
      )}
      {savedNotice && !savingOpen && <p className="field-hint">テンプレートに保存しました</p>}
    </fieldset>
  );
};

/** The server accepts this many. */
const MAX_STEPS = 5;
