import { useState } from 'react';
import { COMMON_PROMPT_LIMIT } from '@agents-office-app/domain';
import type { OfficeSettings } from '@agents-office-app/domain';
import { useDialogForm } from '../../hooks/useDialogForm.ts';
import { TextAreaField } from '../atoms/TextAreaField.tsx';
import { ModalDialog } from '../molecules/ModalDialog.tsx';

export const SettingsModal = ({
  settings,
  onSubmit,
  onClose,
}: {
  settings: OfficeSettings;
  onSubmit: (settings: OfficeSettings) => Promise<void>;
  onClose: () => void;
}) => {
  // Captured once: snapshot refreshes must never overwrite what is being typed.
  const [commonPrompt, setCommonPrompt] = useState(settings.commonPrompt);
  const { busy, error, submit } = useDialogForm(async () => null);

  return (
    <ModalDialog
      title="設定"
      submitLabel={busy ? '保存中…' : '保存する'}
      canSubmit={!busy}
      error={error}
      onSubmit={() => void submit(() => onSubmit({ commonPrompt }))}
      onClose={onClose}
    >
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
    </ModalDialog>
  );
};
