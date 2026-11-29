import { useState } from 'react';
import type { FileAccessArea } from '@agents-office-app/domain';
import { describeError } from '../../lib/tauri/describe-error.ts';

const describe = (readable: boolean | null): string =>
  readable === null ? '対象なし' : readable ? '読み取れます' : '許可されていません';

/** The Mac-wide switch and what macOS itself currently allows. */
export const FileAccessFields = ({
  enabled,
  canOpenSettings,
  onChange,
  onCheck,
  onOpenSettings,
}: {
  enabled: boolean;
  canOpenSettings: boolean;
  onChange: (enabled: boolean) => void;
  onCheck: () => Promise<readonly FileAccessArea[]>;
  onOpenSettings: () => Promise<unknown>;
}) => {
  const [areas, setAreas] = useState<readonly FileAccessArea[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState('');
  const openSettings = async () => {
    setFailure('');
    try {
      await onOpenSettings();
    } catch (error) {
      setFailure(
        `システム設定を開けませんでした。「プライバシーとセキュリティ」を手動で開いてください。（${describeError(error)}）`,
      );
    }
  };
  const check = async () => {
    setChecking(true);
    setFailure('');
    try {
      setAreas(await onCheck());
    } catch (error) {
      setFailure(describeError(error));
    } finally {
      setChecking(false);
    }
  };

  return (
    <fieldset className="file-access">
      <legend>Mac のファイル操作</legend>
      <label className="file-access__switch">
        <input type="checkbox" checked={enabled} onChange={(event) => onChange(event.currentTarget.checked)} />
        Antigravity にも Mac 全体のファイル操作を許可する
      </label>
      <p className="field-hint">
        Claude Code と Codex は、CLI の自動審査を通して作業フォルダの外も操作できます。
        Antigravity には審査がないため、許可すると移動・コピー・フォルダ作成を確認なしで実行します
        （削除はゴミ箱への移動）。
      </p>
      <div className="button-row">
        <button type="button" className="button" disabled={checking} onClick={() => void check()}>
          {checking ? '確認中…' : 'macOS の許可状況を確認'}
        </button>
        {canOpenSettings && (
          <button type="button" className="button" onClick={() => void openSettings()}>
            フルディスクアクセスの設定を開く
          </button>
        )}
      </div>
      {failure && <p className="notice notice--error">{failure}</p>}
      {areas && (
        <dl className="facts">
          {areas.map((area) => (
            <div key={area.id} className="file-access__area">
              <dt>{area.label}</dt>
              <dd data-readable={String(area.readable)}>{describe(area.readable)}</dd>
            </div>
          ))}
        </dl>
      )}
    </fieldset>
  );
};
