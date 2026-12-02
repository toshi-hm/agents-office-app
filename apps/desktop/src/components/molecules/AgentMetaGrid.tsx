import { PROVIDER_LABELS } from '@agents-office-app/domain';
import type { Agent } from '@agents-office-app/domain';
import { EFFORT_LABELS } from '../../domain/agent/provider-options.ts';
import { shortenPath } from '../../domain/shared/format-utils.ts';

export const AgentMetaGrid = ({ agent }: { agent: Agent }) => (
  <dl className="facts">
    <dt>プロバイダ</dt>
    <dd>{PROVIDER_LABELS[agent.provider]}</dd>
    <dt>モデル</dt>
    <dd>{agent.model || '既定'}</dd>
    <dt>思考の深さ</dt>
    <dd>{EFFORT_LABELS[agent.effort]}</dd>
    <dt>作業フォルダ</dt>
    <dd className="facts__path" title={agent.workspacePath}>
      {agent.workspacePath ? shortenPath(agent.workspacePath) : '未設定'}
    </dd>
  </dl>
);
