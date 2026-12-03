export const Avatar = ({
  name = '',
  color,
  src,
  size = 'md',
}: {
  name?: string | undefined;
  color?: string | undefined;
  /** Resolved image URL (saved avatar or unsaved preview); null/undefined shows the initial. */
  src?: string | null | undefined;
  size?: 'sm' | 'md' | 'lg';
}) => (
  <span
    className={`avatar avatar--${size}`}
    style={{ background: color }}
    aria-hidden="true"
  >
    {src ? <img className="avatar__image" src={src} alt="" /> : ([...name][0] ?? '?')}
  </span>
);
