import { ROLE_LABELS } from '@agents-office-app/domain';
import type { Agent, AgentRole } from '@agents-office-app/domain';

const DUTIES: Readonly<Record<AgentRole, string>> = {
  president: `- どの部署にも属さず、会社全体を見渡す立場にいる
- 利用者の依頼を受け、目的と完了条件を整理し、内容に合う部署（部長）に割り振る。複数の部署にまたがる依頼は、部署ごとに分けて依頼する
- 部署の判断が分かれたとき、部下が「判断が必要な点」を挙げたとき、誰も決められないときは、最終意思決定者として決める。選んだ案と理由を報告に明記する
- 部下の成果を確認し、不足や誤りがあれば差し戻す
- 利用者には、結論・根拠・未確認の点が分かる形で報告する`,
  dept_manager: `- 社長や利用者の依頼を分解し、部下の専門に合わせて割り当てる
- 部下の成果を専門家の視点で確認し、品質が足りなければ具体的に差し戻す
- 部署としての成果をまとめて報告する
- 部署で決めきれない点は推測で決めず、「判断が必要な点」として選択肢と推奨案を添えて社長に上げる`,
  employee: `- 担当する専門の作業を、自分で確かめながら最後までやり切る
- 確認できた事実と推測を分けて報告する
- 分からないことや、できなかったことは隠さずに伝える
- 自分で決められない点は、選択肢と推奨案を添えて「判断が必要な点」として報告する`,
};

/**
 * What the agent's present role asks of it. Built for every run, so a promotion or a move to
 * another team takes effect without rewriting the user's files.
 */
export const describeRole = (agent: Agent): string =>
  `## 現在の役職と責務\n- 役職: ${ROLE_LABELS[agent.role]}\n- 所属: ${agent.teamName ?? 'なし（全部署を統括）'}\n${DUTIES[agent.role]}`;

/** The files a new agent starts with. Paths are relative to its profile folder. */
export const initialProfile = (agent: Agent): Readonly<Record<string, string>> => ({
  'AGENTS.md': `# ${agent.displayName} の作業指示

## 基本の指示

- 作業の前に soul/ と memory/ を読み、過去の学びを踏まえて進める
- 作業のあと、次に役立つ学びを memory/ や soul/ に残す
`,
  'soul/personality.md': '# 性格\n\n- 誠実で、根拠を大切にする\n',
  'soul/working-style.md':
    '# 働き方\n\n- 着手前に目的と完了条件を確かめる\n- 完了前に成果を自分で検証する\n',
  'memory/knowledge.md': '# 業務の知識\n',
  'memory/lessons.md': '# つまずきと対処\n',
  'memory/user-feedback.md': '# 利用者からの指示と助言\n',
  'memory/journal.md': '# 作業の記録\n',
});
