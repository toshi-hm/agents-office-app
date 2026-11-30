import { ROLE_LABELS } from '@agents-office-app/domain';
import type { Agent, Team } from '@agents-office-app/domain';
import { groupAgentsByTeam } from '../../lib/view/group-agents.ts';
import { SelectField } from '../atoms/SelectField.tsx';

export function TaskAssigneeField({
  teams,
  agents,
  value,
  onChange,
  placeholder,
}: {
  teams: readonly Team[];
  agents: readonly Agent[];
  value: string;
  onChange: (agentId: string) => void;
  /** Shown while no one is chosen (`value` is empty). */
  placeholder?: string;
}) {
  return (
    <SelectField label="担当する社員" value={value} onChange={onChange}>
      {placeholder && value === '' && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {groupAgentsByTeam(teams, agents)
        .filter((group) => group.agents.length > 0)
        .map(({ team, agents: members }) => (
          <optgroup key={team.id} label={team.name}>
            {members.map((item) => (
              <option key={item.id} value={item.id}>
                {item.displayName}（{ROLE_LABELS[item.role]}）
              </option>
            ))}
          </optgroup>
        ))}
    </SelectField>
  );
}
