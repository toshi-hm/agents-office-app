import type { ReactNode } from 'react';

/** Pure layout template: full-bleed stage with floating HUD bar and optional popover slot. */
export const MiniOfficeLayout = ({
  native,
  stage,
  hud,
  popover,
}: {
  /** Native windows keep the traffic lights, so the bar starts to their right. */
  native: boolean;
  stage: ReactNode;
  hud: ReactNode;
  popover?: ReactNode;
}) => (
  <div className="mini" data-native={native}>
    <div className="mini__stage">{stage}</div>
    {hud}
    {popover}
  </div>
);
