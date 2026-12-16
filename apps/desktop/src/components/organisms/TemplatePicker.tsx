import { ConfirmButton } from '../atoms/ConfirmButton.tsx';
import { createContext, useContext, useState } from 'react';
import { fillTemplate, templateVariables } from '@agents-office-app/domain';
import type { Agent, PromptTemplate } from '@agents-office-app/domain';
import type { OfficeRepository } from '../../domain/ports/office-repository.ts';
import { SelectField, TextAreaField, TextField } from '../atoms/index.ts';

export const TemplateContext = createContext<{
  api: Pick<OfficeRepository, 'listTemplates' | 'saveTemplate' | 'deleteTemplate'>;
  agents: readonly Agent[];
} | null>(null);

export const TemplatePicker = ({
  onInsert,
}: {
  onInsert: (text: string, id: string | null) => void;
}) => {
  const context = useContext(TemplateContext);
  const [items, setItems] = useState<PromptTemplate[] | null>(null);
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState<PromptTemplate | null>(null);
  const [values, setValues] = useState(new Map<string, string>());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!context) return null;
  const { api, agents } = context;
  const current = items?.find((item) => item.id === selected);
  const names = templateVariables(current?.prompt ?? '');
  const choose = (id: string) => {
    setSelected(id);
    setValues(new Map());
    setDraft(null);
    setError('');
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch {
      setError('テンプレートを処理できませんでした。もう一度お試しください。');
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setItems(null);
    choose('');
  };
  return (
    <div
      className="template-picker"
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.stopPropagation();
          if (event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing)
            event.preventDefault();
        }
      }}
    >
      <button
        type="button"
        className="link"
        disabled={busy}
        onClick={() =>
          items ? close() : void run(async () => setItems(await api.listTemplates()))
        }
      >
        {items ? 'テンプレートを閉じる' : '依頼テンプレート'}
      </button>
      {error && (
        <p role="alert" className="notice notice--error">
          {error}
        </p>
      )}
      {items &&
        (draft ? (
          <fieldset disabled={busy}>
            <TextField
              label="名前"
              value={draft.name}
              onChange={(name) => setDraft({ ...draft, name })}
            />
            <TextAreaField
              label="本文"
              placeholder="例：{{PRのURL}} をレビューして"
              rows={3}
              value={draft.prompt}
              onChange={(prompt) => setDraft({ ...draft, prompt })}
            />
            <SelectField
              label="既定の担当（仕事を依頼するとき）"
              value={draft.agentId ?? ''}
              onChange={(id) => setDraft({ ...draft, agentId: id || null })}
            >
              <option value="">指定なし</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.displayName}
                </option>
              ))}
            </SelectField>
            <div className="button-row">
              <button
                type="button"
                className="button"
                disabled={!draft.name.trim() || !draft.prompt.trim()}
                onClick={() =>
                  void run(async () => {
                    const { id, ...input } = draft;
                    const saved = await api.saveTemplate(input, id || undefined);
                    setItems([...items.filter((item) => item.id !== id), saved]);
                    choose(saved.id);
                  })
                }
              >
                保存
              </button>
              <button type="button" className="link" onClick={() => choose(selected)}>
                キャンセル
              </button>
            </div>
          </fieldset>
        ) : (
          <>
            {items.length > 0 && (
              <SelectField label="テンプレート" value={selected} disabled={busy} onChange={choose}>
                <option value="">選択してください</option>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </SelectField>
            )}
            {current && (
              <>
                {names.map((name) => (
                  <TextField
                    key={name}
                    label={name}
                    value={values.get(name) ?? ''}
                    onChange={(value) => setValues(new Map(values).set(name, value))}
                  />
                ))}
                <button
                  type="button"
                  className="button"
                  disabled={busy || names.some((name) => !values.get(name)?.trim())}
                  onClick={() => {
                    onInsert(fillTemplate(current.prompt, values), current.agentId);
                    close();
                  }}
                >
                  依頼欄に差し込む
                </button>
              </>
            )}
            <div className="button-row">
              <button
                type="button"
                disabled={busy}
                className="link"
                onClick={() => setDraft({ id: '', name: '', prompt: '', agentId: null })}
              >
                新規作成
              </button>
              {current && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    className="link"
                    onClick={() => setDraft(current)}
                  >
                    編集
                  </button>
                  <ConfirmButton
                    key={current.id}
                    disabled={busy}
                    confirmLabel="削除する"
                    onConfirm={() => {
                      void run(async () => {
                        await api.deleteTemplate(current.id);
                        setItems(items.filter((item) => item.id !== current.id));
                        choose('');
                      });
                    }}
                  >
                    削除
                  </ConfirmButton>
                </>
              )}
            </div>
          </>
        ))}
    </div>
  );
};
