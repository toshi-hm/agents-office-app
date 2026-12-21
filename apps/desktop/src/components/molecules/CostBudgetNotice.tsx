import type { OfficeSnapshot } from '@agents-office-app/domain';

/** Stays visible even when an agent or a different request is selected. */
export const CostBudgetNotice = ({ snapshot }: { snapshot: OfficeSnapshot | null }) => {
  const budget = snapshot?.costBudget;
  if (!budget || (!budget.officeReason && !Object.keys(budget.blockedAgents).length)) return null;
  return (
    <div className="cost-budget-notice notice notice--error" role="alert">
      {budget.officeReason && <p>{budget.officeReason}</p>}
      {Object.entries(budget.blockedAgents).map(([id, reason]) => (
        <p key={id}>
          {snapshot?.agents.find((agent) => agent.id === id)?.displayName ?? '社員'}: {reason}
        </p>
      ))}
      <p>
        予約・スケジュールと、リレーを含む待機中の仕事を一時停止しています。設定で上限を変更できます。
      </p>
    </div>
  );
};
