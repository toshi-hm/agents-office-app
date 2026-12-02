import { Check, ShieldAlert, X } from 'lucide-react';
import type { ApprovalDecision, ApprovalRequest } from '@agents-office-app/domain';
import { formatRelativeTime } from '../../domain/shared/format-utils.ts';

export const ApprovalCard = ({
  approval,
  agentName,
  busy,
  onDecide,
  onSelectAgent,
}: {
  approval: ApprovalRequest;
  /** Shown as a link to the agent when the card is outside that agent's inspector. */
  agentName?: string | undefined;
  busy: boolean;
  onDecide: (approvalId: string, decision: ApprovalDecision) => void;
  onSelectAgent?: ((agentId: string) => void) | undefined;
}) => (
  <article
    className="approval"
    data-tool={approval.toolName}
    aria-label={`承認依頼: ${approval.summary}`}
  >
    <header className="approval__header">
      <ShieldAlert size={15} aria-hidden="true" />
      <span className="approval__tool">{approval.toolName}</span>
      <time dateTime={approval.createdAt}>{formatRelativeTime(approval.createdAt)}</time>
    </header>
    {agentName && onSelectAgent && (
      <button type="button" className="link" onClick={() => onSelectAgent(approval.agentId)}>
        {agentName}からの依頼
      </button>
    )}
    <p className="approval__summary">{approval.summary}</p>
    {approval.detail && <pre className="approval__detail">{approval.detail}</pre>}
    <div className="approval__actions">
      <button
        type="button"
        className="button button--deny"
        disabled={busy}
        onClick={() => onDecide(approval.id, 'deny')}
      >
        <X size={14} aria-hidden="true" />
        却下
      </button>
      <button
        type="button"
        className="button button--allow"
        disabled={busy}
        onClick={() => onDecide(approval.id, 'allow')}
      >
        <Check size={14} aria-hidden="true" />
        許可
      </button>
    </div>
  </article>
);
