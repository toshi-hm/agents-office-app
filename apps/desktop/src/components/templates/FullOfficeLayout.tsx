import type { ReactNode } from 'react';

/** Pure layout template: title bar above the 3-pane workspace (sidebar, stage, inspector). */
export const FullOfficeLayout = ({
  titleBar,
  sidebar,
  stage,
  inspector,
}: {
  titleBar: ReactNode;
  sidebar: ReactNode;
  stage: ReactNode;
  inspector: ReactNode;
}) => (
  <>
    {titleBar}
    <div className="workspace">
      {sidebar}
      {stage}
      {inspector}
    </div>
  </>
);
