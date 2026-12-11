import type { ReactNode } from 'react';

/** A card at the lower right that offers something without blocking the rest of the office. */
export const NoticeCard = ({
  title,
  children,
  percent,
  actions,
}: {
  title: string;
  children: ReactNode;
  /** Shows a progress bar while something is on its way. */
  percent?: number | undefined;
  actions?: ReactNode;
}) => (
  <section className="notice-card" aria-label={title}>
    <strong>{title}</strong>
    <div className="notice-card__text" role={percent === undefined ? 'status' : undefined}>
      {children}
    </div>
    {percent !== undefined && <progress max={100} value={percent} aria-label={title} />}
    {actions && <div className="button-row button-row--end">{actions}</div>}
  </section>
);
