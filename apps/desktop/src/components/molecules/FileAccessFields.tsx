import type { FileAccessArea } from '@agents-office-app/domain';

const describe = (readable: boolean | null): string =>
  readable === null ? '対象なし' : readable ? '読み取れます' : '許可されていません';

/** Pure presentation of the Mac-wide file access switch and probe result. */
export const FileAccessFields = ({
  enabled,
  canOpenSettings,
  areas,
  checking,
  failure,
  onChange,
  onCheck,
  onOpenSettings,
}: {
  enabled: boolean;
  canOpenSettings: boolean;
  areas: readonly FileAccessArea[] | null;
  checking: boolean;
  failure: string;
  onChange: (enabled: boolean) => void;
  onCheck: () => void;
  onOpenSettings: () => void;
}) => (
  <fieldset className="file-access">
    <legend>Mac のファイル操作</legend>
    <label className="file-access__switch">
      <input
        type="checkbox"
        checked={enabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      Antigravity にも Mac 全体のファイル操作を許可する
    </label>
    <p className="field-hint">
      Claude Code と Codex は、CLI の自動審査を通して作業フォルダの外も操作できます。 Antigravity
      には審査がないため、許可すると移動・コピー・フォルダ作成を確認なしで実行します
      （削除はゴミ箱への移動）。
    </p>
    <div className="button-row">
      <button type="button" className="button" disabled={checking} onClick={onCheck}>
        {checking ? '確認中…' : 'macOS の許可状況を確認'}
      </button>
      {canOpenSettings && (
        <button type="button" className="button" onClick={onOpenSettings}>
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
