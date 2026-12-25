import { useState } from 'react';
import { COMMON_PROMPT_LIMIT, isLogRetentionDays, isCostLimits } from '@agents-office-app/domain';
import type {
  FileAccessArea,
  GitVersionStatus,
  IntegrationId,
  IntegrationReport,
  OfficeSettings,
  UpdateSettingsInput,
  Agent,
} from '@agents-office-app/domain';
import { useDialogForm } from '../../application/hooks/useDialogForm.ts';
import { useFileAccessCheck } from '../../application/hooks/useFileAccessCheck.ts';
import { useIntegrationCheck } from '../../application/hooks/useIntegrationCheck.ts';
import { getGitVersionWarning } from '../../domain/settings/git-warning.ts';
import { buildSettingsInput } from '../../domain/settings/settings-input.ts';
import { TextAreaField } from '../atoms/TextAreaField.tsx';
import { TextField } from '../atoms/TextField.tsx';
import { FileAccessFields } from '../molecules/FileAccessFields.tsx';
import { IntegrationFields } from '../molecules/IntegrationFields.tsx';
import { ModalDialog } from './ModalDialog.tsx';

export const SettingsModal = ({
  settings,
  git,
  agents = [],
  canOpenSystemSettings,
  onCheckFileAccess,
  onOpenSystemSettings,
  onLoadIntegrations,
  onCheckIntegrations,
  onSubmit,
  onClose,
}: {
  settings: OfficeSettings;
  git?: GitVersionStatus;
  agents?: readonly Agent[];
  canOpenSystemSettings: boolean;
  onCheckFileAccess: () => Promise<readonly FileAccessArea[]>;
  onOpenSystemSettings: () => Promise<unknown>;
  onLoadIntegrations: () => Promise<IntegrationReport | null>;
  onCheckIntegrations: () => Promise<IntegrationReport>;
  onSubmit: (changes: UpdateSettingsInput) => Promise<void>;
  onClose: () => void;
}) => {
  // Captured once: snapshot refreshes must never overwrite what is being typed.
  const [opened] = useState(settings);
  const [dailyLimit, setDailyLimit] = useState(String(opened.costLimits?.dailyUsd ?? ''));
  const [monthlyLimit, setMonthlyLimit] = useState(String(opened.costLimits?.monthlyUsd ?? ''));
  const activeAgentIds = new Set(agents.map((agent) => agent.id));
  const [agentLimits, setAgentLimits] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(opened.costLimits?.agentDailyUsd ?? {})
        .filter(([id]) => activeAgentIds.has(id))
        .map(([id, value]) => [id, String(value)]),
    ),
  );
  const parseLimit = (value: string) =>
    value.trim() === '' ? null : /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
  const costLimits = {
    dailyUsd: parseLimit(dailyLimit),
    monthlyUsd: parseLimit(monthlyLimit),
    agentDailyUsd: Object.fromEntries(
      Object.entries(agentLimits).flatMap(([id, value]) => {
        if (!activeAgentIds.has(id)) return [];
        const limit = parseLimit(value);
        return limit === null ? [] : [[id, limit]];
      }),
    ),
  };
  const [commonPrompt, setCommonPrompt] = useState(opened.commonPrompt);
  const [retentionInput, setRetentionInput] = useState(String(opened.logRetentionDays));
  const logRetentionDays = /^[0-9]+$/.test(retentionInput) ? Number(retentionInput) : NaN;
  const validRetention = isLogRetentionDays(logRetentionDays);
  const [macFileAccess, setMacFileAccess] = useState(opened.macFileAccess);
  const [autoDeleteMergedWorktree, setAutoDeleteMergedWorktree] = useState(
    opened.autoDeleteMergedWorktree,
  );
  const [planApproval, setPlanApproval] = useState(opened.planApproval);
  const [integrations, setIntegrations] = useState<readonly IntegrationId[]>(opened.integrations);
  const { busy, error, submit } = useDialogForm(async () => null);
  const fileAccess = useFileAccessCheck(onCheckFileAccess, onOpenSystemSettings);
  const integrationCheck = useIntegrationCheck(onLoadIntegrations, onCheckIntegrations);
  const gitWarning = getGitVersionWarning(git);

  return (
    <ModalDialog
      title="設定"
      submitLabel={busy ? '保存中…' : '保存する'}
      canSubmit={!busy && validRetention && isCostLimits(costLimits)}
      busy={busy}
      error={error}
      onSubmit={() =>
        void submit(() =>
          onSubmit(
            buildSettingsInput(opened, {
              commonPrompt,
              macFileAccess,
              planApproval,
              integrations,
              logRetentionDays,
              autoDeleteMergedWorktree,
              costLimits,
            }),
          ),
        )
      }
      onClose={onClose}
    >
      {gitWarning && (
        <p className="notice notice--error" role="alert">
          {gitWarning}
        </p>
      )}
      <TextAreaField
        label="共通の事前プロンプト"
        data-autofocus
        rows={10}
        maxLength={COMMON_PROMPT_LIMIT}
        value={commonPrompt}
        placeholder={'例:\n- 日本語で回答する\n- main ブランチに直接コミットしない'}
        onChange={setCommonPrompt}
      />
      <p className="field-hint">
        すべての社員への依頼で、依頼内容の前に付けて渡します。保存後に開始する仕事から反映します。
      </p>
      <TextField
        label="実行ログの保持日数"
        inputMode="numeric"
        value={retentionInput}
        aria-invalid={!validRetention}
        onChange={setRetentionInput}
      />
      <p className="field-hint">
        終了した実行のログを何日残すかを整数で指定します。0 日にすると自動削除を停止します。
      </p>
      <label className="file-access__switch">
        <input
          type="checkbox"
          checked={autoDeleteMergedWorktree}
          onChange={(event) => setAutoDeleteMergedWorktree(event.currentTarget.checked)}
        />
        マージした worktree を自動で削除する
      </label>
      <p className="field-hint">
        マージしたコミットと作業ツリーが一致し、未マージのコミットがないときだけ、worktree
        と専用ブランチを削除します。
      </p>
      <fieldset className="file-access">
        <legend>仕事の割り当て</legend>
        <label className="file-access__switch">
          <input
            type="checkbox"
            checked={planApproval}
            onChange={(event) => setPlanApproval(event.currentTarget.checked)}
          />
          計画承認モードを有効にする
        </label>
        <p className="field-hint">
          社長・部長が部下へ仕事を割り当てる前に、担当者と依頼内容の一覧を承認カードで確認・編集できます。
        </p>
      </fieldset>
      <TextField
        label="1 日の費用上限（USD）"
        inputMode="decimal"
        value={dailyLimit}
        aria-invalid={Number.isNaN(costLimits.dailyUsd)}
        onChange={setDailyLimit}
      />
      <TextField
        label="月の費用上限（USD）"
        inputMode="decimal"
        value={monthlyLimit}
        aria-invalid={Number.isNaN(costLimits.monthlyUsd)}
        onChange={setMonthlyLimit}
      />
      {agents.map((agent) => (
        <TextField
          key={agent.id}
          label={`${agent.displayName}の 1 日の費用上限（USD）`}
          inputMode="decimal"
          value={agentLimits[agent.id] ?? ''}
          aria-invalid={Number.isNaN(costLimits.agentDailyUsd[agent.id])}
          onChange={(value) => setAgentLimits((current) => ({ ...current, [agent.id]: value }))}
        />
      ))}
      <p className="field-hint">
        空欄は上限なし、0
        は開始を停止します。上限に達すると予約・スケジュールの送信と待機中の仕事の開始を一時停止します。実行中の仕事は継続します。サーバーの現地時刻で日・月を区切り、日付の切り替わりや上限の変更後に再開します。費用が不明の実行は合計に含みません。
      </p>
      <FileAccessFields
        enabled={macFileAccess}
        canOpenSettings={canOpenSystemSettings}
        areas={fileAccess.areas}
        checking={fileAccess.checking}
        failure={fileAccess.failure}
        onChange={setMacFileAccess}
        onCheck={() => void fileAccess.check()}
        onOpenSettings={() => void fileAccess.openSettings()}
      />
      <IntegrationFields
        enabled={integrations}
        report={integrationCheck.report}
        checking={integrationCheck.checking}
        failure={integrationCheck.failure}
        onChange={setIntegrations}
        onCheck={() => void integrationCheck.check()}
      />
    </ModalDialog>
  );
};
