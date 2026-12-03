import { ACTIVITY_LABELS } from '@agents-office-app/domain';
import type { AgentActivity } from '@agents-office-app/domain';

export const ActivityBadge = ({ activity }: { activity: AgentActivity }) => (
  <span className="chip" data-activity={activity}>
    {ACTIVITY_LABELS[activity]}
  </span>
);
