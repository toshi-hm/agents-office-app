import type {
  Agent,
  AgentRole,
  ProviderKind,
  ReasoningEffort,
  Team,
} from '@agents-office-app/domain';
import { DEFAULT_MODELS } from './provider-models.ts';

export const AVATAR_COLORS: readonly string[] = [
  '#c58b4e',
  '#5f8f6b',
  '#4f9d9a',
  '#c9605a',
  '#6c7fc4',
  '#a876b8',
  '#d9a23b',
  '#7b8a8f',
];

/** What saving the form does to the face picture. */
export type AvatarChange =
  | Readonly<{ kind: 'keep' }>
  | Readonly<{ kind: 'set'; image: Blob }>
  | Readonly<{ kind: 'remove' }>;

export type AgentForm = Readonly<{
  displayName: string;
  role: AgentRole;
  /** Empty for the president, who belongs to no department. */
  teamId: string;
  provider: ProviderKind;
  model: string;
  effort: ReasoningEffort;
  workspacePath: string;
  avatarColor: string;
  avatar: AvatarChange;
}>;

export const createAgentForm = (agent: Agent | undefined, teams: readonly Team[]): AgentForm => {
  if (agent) {
    return {
      displayName: agent.displayName,
      role: agent.role,
      teamId: agent.teamId ?? '',
      provider: agent.provider,
      model: agent.model,
      effort: agent.effort,
      workspacePath: agent.workspacePath,
      avatarColor: agent.avatarColor,
      avatar: { kind: 'keep' },
    };
  }
  const team =
    [...teams].sort((a, b) => a.sortOrder - b.sortOrder).find((t) => t.kind === 'department') ??
    teams[0];
  return {
    displayName: '',
    role: 'employee',
    teamId: team?.id ?? '',
    provider: 'claude',
    model: DEFAULT_MODELS.claude,
    effort: 'medium',
    workspacePath: '',
    avatarColor: team?.color ?? AVATAR_COLORS[1]!,
    avatar: { kind: 'keep' },
  };
};

export const isHexColor = (value: string): boolean => /^#[0-9a-f]{6}$/i.test(value);

export const validateAgentForm = (form: AgentForm): string | null => {
  if (!form.displayName.trim()) return '名前を入力してください';
  if (form.role !== 'president' && !form.teamId) return 'チームを選んでください';
  return null;
};
