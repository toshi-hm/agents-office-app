import { PROVIDER_LABELS, type ExternalSession } from '@agents-office-app/domain';
import { shortenPath } from '../shared/format-utils.ts';

/** Where an agent's external CLI session runs, e.g. "Claude Code・~/work/app". */
export const describeExternalLocation = (session: ExternalSession): string =>
  `${PROVIDER_LABELS[session.provider]}・${session.cwd ? shortenPath(session.cwd) : '場所は不明'}`;

/** Hover text with the parts the short form leaves out: the full directory and the command. */
export const describeExternalSessionDetail = (session: ExternalSession): string =>
  [session.cwd, session.command].filter(Boolean).join('\n');
