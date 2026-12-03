export const OfficeStats = ({
  workingCount,
  queuedTasks,
  pendingApprovals,
  externalSessionsCount,
}: {
  workingCount: number;
  queuedTasks: number;
  pendingApprovals: number;
  externalSessionsCount: number;
}) => (
  <dl className="stats">
    <div>
      <dt>作業中</dt>
      <dd>{workingCount}</dd>
    </div>
    <div>
      <dt>順番待ち</dt>
      <dd>{queuedTasks}</dd>
    </div>
    <div data-alert={pendingApprovals > 0}>
      <dt>承認待ち</dt>
      <dd>{pendingApprovals}</dd>
    </div>
    <div>
      <dt>外部CLI</dt>
      <dd>{externalSessionsCount}</dd>
    </div>
  </dl>
);
