import { INTEGRATIONS } from '@agents-office-app/domain';
import type { IntegrationId, IntegrationReport } from '@agents-office-app/domain';
import { describeIntegration, toggleIntegration } from '../../domain/settings/integrations.ts';

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Pure presentation of external CLI service switches and connection status. */
export const IntegrationFields = ({
  enabled,
  report,
  checking,
  failure,
  onChange,
  onCheck,
}: {
  enabled: readonly IntegrationId[];
  report: IntegrationReport | null;
  checking: boolean;
  failure: string;
  onChange: (enabled: readonly IntegrationId[]) => void;
  onCheck: () => void;
}) => (
  <fieldset className="file-access integrations">
    <legend>外部サービス連携</legend>
    <p className="field-hint">
      チェックしたサービスだけを社員が使えます。接続とサインインは CLI ごとに行います。
      外したサービスは、Claude Code と Codex では実行のたびに止めます。Antigravity
      は指示で禁じるだけです。
    </p>
    <div className="button-row button-row--between">
      <span className="field-hint">
        {report ? `確認: ${formatTime(report.checkedAt)}` : '接続状況はまだ確認していません'}
      </span>
      <button type="button" className="button" disabled={checking} onClick={onCheck}>
        {checking ? '確認中…（最大1分）' : '接続状況を確認'}
      </button>
    </div>
    {failure && <p className="notice notice--error">{failure}</p>}
    {report?.errors.length ? (
      <p className="notice">
        {report.errors.map((error) => `${error.provider}: ${error.message}`).join('\n')}
      </p>
    ) : null}
    <ul className="integrations__list">
      {INTEGRATIONS.map((service) => (
        <li key={service.id} className="integrations__item">
          <label className="file-access__switch">
            <input
              type="checkbox"
              checked={enabled.includes(service.id)}
              onChange={(event) =>
                onChange(toggleIntegration(enabled, service.id, event.currentTarget.checked))
              }
            />
            <strong>{service.label}</strong>
            <span className="field-hint">{service.purpose}</span>
          </label>
          <div className="integrations__states">
            {describeIntegration(service.id, report).map((cell) => (
              <span key={cell.provider} className="integrations__state" data-state={cell.state}>
                {cell.label}: {cell.text}
              </span>
            ))}
          </div>
          <details className="integrations__setup">
            <summary>接続のしかた</summary>
            {service.setup.claudeConnector && (
              <p className="field-hint">
                Claude Code: claude.ai の「設定 › コネクタ」で接続します（
                <span className="facts__path">{service.setup.claudeConnector}</span>）。
              </p>
            )}
            {service.setup.commands.map((command) => (
              <code key={command} className="facts__path integrations__command">
                {command}
              </code>
            ))}
            {service.setup.commands.some(
              (command) => command.startsWith('claude ') && command.includes('--transport http'),
            ) && (
              <p className="field-hint">
                claude mcp add のあとは、claude を起動して /mcp からサインインします。
              </p>
            )}
            {service.setup.note && <p className="field-hint">{service.setup.note}</p>}
          </details>
        </li>
      ))}
    </ul>
  </fieldset>
);
