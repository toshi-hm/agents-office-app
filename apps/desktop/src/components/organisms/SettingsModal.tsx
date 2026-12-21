import { useState } from 'react';
import { COMMON_PROMPT_LIMIT, isLogRetentionDays } from '@agents-office-app/domain';
import type {
  FileAccessArea,
  GitVersionStatus,
  IntegrationId,
  IntegrationReport,
  OfficeSettings,
  UpdateSettingsInput,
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
  const [commonPrompt, setCommonPrompt] = useState(opened.commonPrompt);
  const [retentionInput, setRetentionInput] = useState(String(opened.logRetentionDays));
  const logRetentionDays = /^[0-9]+$/.test(retentionInput) ? Number(retentionInput) : NaN;
  const validRetention = isLogRetentionDays(logRetentionDays);
  const [macFileAccess, setMacFileAccess] = useState(opened.macFileAccess);
  const [integrations, setIntegrations] = useState<readonly IntegrationId[]>(opened.integrations);
  const { busy, error, submit } = useDialogForm(async () => null);
  const fileAccess = useFileAccessCheck(onCheckFileAccess, onOpenSystemSettings);
  const integrationCheck = useIntegrationCheck(onLoadIntegrations, onCheckIntegrations);
  const gitWarning = getGitVersionWarning(git);

  return (
    <ModalDialog
      title="設定"
      submitLabel={busy ? '保存中…' : '保存する'}
      canSubmit={!busy && validRetention}
      error={error}
      onSubmit={() =>
        void submit(() =>
          onSubmit(
            buildSettingsInput(opened, {
              commonPrompt,
              macFileAccess,
              integrations,
              logRetentionDays,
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
