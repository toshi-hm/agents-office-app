import type { OfficeSnapshot } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import { groupAgentsByTeam } from '../../domain/agent/group-agents.ts';
import { TeamSection } from '../molecules/TeamSection.tsx';

export const AgentRosterPanel = ({
  snapshot,
  avatarUrls,
  selectedId,
  actions,
}: {
  snapshot: OfficeSnapshot;
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  selectedId: string | null;
  actions: OfficeActions;
}) => {
  const groups = groupAgentsByTeam(snapshot.teams, snapshot.agents);
  return (
    <>
      {groups.map(({ team, agents }) => (
        <TeamSection
          key={team.id}
          team={team}
          agents={agents}
          avatarUrls={avatarUrls}
          activities={snapshot.agentActivities}
          selectedId={selectedId}
          onSelect={actions.select}
        />
      ))}
    </>
  );
};
