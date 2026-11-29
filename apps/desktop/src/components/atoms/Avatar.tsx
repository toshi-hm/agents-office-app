import type { Agent } from '@agents-office-app/domain';
import { useAvatarUrl } from '../../lib/avatar/avatar-context.ts';

export const Avatar = ({
  agent,
  size = 'md',
  preview,
}: {
  agent: Agent | undefined;
  size?: 'sm' | 'md' | 'lg';
  /** A picture chosen in a form and not saved yet; null shows the initial instead. */
  preview?: string | null;
}) => {
  const saved = useAvatarUrl(agent);
  const url = preview === undefined ? saved : preview;
  const name = agent?.displayName ?? '';
  return (
    <span
      className={`avatar avatar--${size}`}
      style={{ background: agent?.avatarColor }}
      aria-hidden="true"
    >
      {url ? <img className="avatar__image" src={url} alt="" /> : ([...name][0] ?? '?')}
    </span>
  );
};
