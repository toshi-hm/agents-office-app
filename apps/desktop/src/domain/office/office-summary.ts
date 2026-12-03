import type { OfficeHealth, OfficeSnapshot } from '@agents-office-app/domain';
import { getPendingApprovals } from '../approval/pending-approvals.ts';

export type ActivityCounts = Readonly<{
  working: number;
  waiting: number;
  external: number;
  error: number;
}>;

export const countByActivity = (snapshot: OfficeSnapshot): ActivityCounts => {
  const counts = { working: 0, waiting: 0, external: 0, error: 0 };
  for (const agent of snapshot.agents) {
    const activity = snapshot.agentActivities[agent.id];
    if (activity === 'working' || activity === 'starting') counts.working += 1;
    else if (activity === 'waiting_approval') counts.waiting += 1;
    else if (activity === 'external') counts.external += 1;
    else if (activity === 'error') counts.error += 1;
  }
  return counts;
};

export const formatSlotMeter = (health: OfficeHealth | null | undefined): string =>
  health ? `${health.slotsUsed} / ${health.slotsTotal} 枠` : '– / 4 枠';

export const getTraySummary = (snapshot: OfficeSnapshot) => ({
  runningCount: snapshot.health.runningExecutions,
  pendingApprovals: getPendingApprovals(snapshot.approvals).length,
});
