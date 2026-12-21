import { useState } from 'react';
import { Check, ShieldAlert, Trash2, X } from 'lucide-react';
import { PLAN_APPROVAL_TOOL, parseDelegationPlan } from '@agents-office-app/domain';
import type {
  Agent,
  ApprovalDecision,
  ApprovalRequest,
  DelegationPlanItem,
} from '@agents-office-app/domain';
import {
  canApproveDelegationRows,
  createDelegationRows,
  getPlanDelegateOptions,
  removeDelegationRow,
  toDelegationPlan,
  updateDelegationRow,
} from '../../domain/approval/delegation-plan.ts';
import { formatRelativeTime } from '../../domain/shared/format-utils.ts';

export const ApprovalCard = ({
  approval,
  agents = [],
  agentName,
  busy,
  onDecide,
  onSelectAgent,
}: {
  approval: ApprovalRequest;
  /** Used to populate delegate choices when editing a delegation plan. */
  agents?: readonly Agent[] | undefined;
  /** Shown as a link to the agent when the card is outside that agent's inspector. */
  agentName?: string | undefined;
  busy: boolean;
  onDecide: (
    approvalId: string,
    decision: ApprovalDecision,
    delegations?: readonly DelegationPlanItem[],
  ) => void;
  onSelectAgent?: ((agentId: string) => void) | undefined;
}) => {
  const initialPlan =
    approval.toolName === PLAN_APPROVAL_TOOL ? parseDelegationPlan(approval.detail) : null;
  const [rows, setRows] = useState(() => (initialPlan ? createDelegationRows(initialPlan) : null));
  const isPlan = rows !== null;
  const canAllow = !busy && (!isPlan || canApproveDelegationRows(rows));

  return (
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
      <p className="approval__summary">
        {isPlan ? `割り当て計画 ${rows.length}件` : approval.summary}
      </p>
      {isPlan ? (
        rows.length === 0 ? (
          <p className="approval__plan-empty">割り当てがありません。却下して終了してください。</p>
        ) : (
          <ul className="approval__plan">
            {rows.map((row) => {
              const options = getPlanDelegateOptions(approval.agentId, agents, row.to);
              return (
                <li key={row.key} className="approval__plan-row">
                  <div className="approval__plan-row-header">
                    <select
                      className="approval__plan-select"
                      aria-label="担当社員"
                      value={row.to}
                      disabled={busy}
                      onChange={(event) =>
                        setRows((current) =>
                          current
                            ? updateDelegationRow(current, row.key, {
                                to: event.currentTarget.value,
                              })
                            : current,
                        )
                      }
                    >
                      {options.length > 0 ? (
                        options.map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.displayName}
                          </option>
                        ))
                      ) : (
                        <option value={row.to}>{row.to}</option>
                      )}
                    </select>
                    <button
                      type="button"
                      className="button button--danger-quiet approval__plan-remove"
                      aria-label="この割り当てを削除"
                      disabled={busy}
                      onClick={() =>
                        setRows((current) =>
                          current ? removeDelegationRow(current, row.key) : current,
                        )
                      }
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                  <input
                    type="text"
                    className="approval__plan-title"
                    aria-label="件名"
                    maxLength={80}
                    value={row.title}
                    aria-invalid={row.title.trim().length === 0}
                    disabled={busy}
                    onChange={(event) =>
                      setRows((current) =>
                        current
                          ? updateDelegationRow(current, row.key, {
                              title: event.currentTarget.value,
                            })
                          : current,
                      )
                    }
                  />
                  <textarea
                    className="approval__plan-instructions"
                    aria-label="依頼文"
                    rows={3}
                    value={row.instructions}
                    aria-invalid={row.instructions.trim().length === 0}
                    disabled={busy}
                    onChange={(event) =>
                      setRows((current) =>
                        current
                          ? updateDelegationRow(current, row.key, {
                              instructions: event.currentTarget.value,
                            })
                          : current,
                      )
                    }
                  />
                </li>
              );
            })}
          </ul>
        )
      ) : (
        approval.detail && <pre className="approval__detail">{approval.detail}</pre>
      )}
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
          disabled={!canAllow}
          onClick={() =>
            isPlan
              ? onDecide(approval.id, 'allow', toDelegationPlan(rows))
              : onDecide(approval.id, 'allow')
          }
        >
          <Check size={14} aria-hidden="true" />
          許可
        </button>
      </div>
    </article>
  );
};
