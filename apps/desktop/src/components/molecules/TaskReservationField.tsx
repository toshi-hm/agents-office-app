import { FieldGroup } from '../atoms/FieldGroup.tsx';

/** Sends the request once at a chosen local time instead of now. Null means now. */
export const TaskReservationField = ({
  runAt,
  problem,
  onChange,
}: {
  runAt: string | null;
  problem: string | null;
  onChange: (runAt: string | null) => void;
}) => (
  <>
    <label className="file-access__switch">
      <input
        type="checkbox"
        checked={runAt !== null}
        onChange={(event) => onChange(event.currentTarget.checked ? '' : null)}
      />
      送信日時を指定
    </label>
    {runAt !== null && (
      <FieldGroup label="送信日時">
        <input
          type="datetime-local"
          required
          value={runAt}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      </FieldGroup>
    )}
    {runAt !== null && (
      <p className="field-hint">
        {problem ??
          'この日時に1回だけ依頼します。アプリを閉じている間に過ぎたら、次の起動時に確認します。'}
      </p>
    )}
  </>
);
