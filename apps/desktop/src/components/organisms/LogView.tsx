import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Maximize2 } from 'lucide-react';
import type { ExecutionLog } from '@agents-office-app/domain';
import { LogContent } from '../molecules/LogContent.tsx';
import { LogDialog } from './LogDialog.tsx';

const BOTTOM_SLACK_PX = 24;

/**
 * Agent output. While the task is live it follows new lines until the reader scrolls up;
 * a finished one opens at the top, ready to read.
 */
export const LogView = ({ logs, live }: { logs: readonly ExecutionLog[]; live: boolean }) => {
  const container = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(live);
  const [expanded, setExpanded] = useState(false);
  const lastKey = logs.at(-1)?.id;

  useLayoutEffect(() => {
    const element = container.current;
    if (element && following) element.scrollTop = element.scrollHeight;
  }, [following, lastKey, logs.length]);

  return (
    <div className="log">
      {logs.length > 0 && (
        <button type="button" className="link log__expand" onClick={() => setExpanded(true)}>
          <Maximize2 size={11} aria-hidden="true" />
          大きく表示
        </button>
      )}
      <div
        ref={container}
        className="log__scroll"
        role="log"
        aria-label="実行ログ"
        tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget;
          setFollowing(
            element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK_PX,
          );
        }}
      >
        <LogContent logs={logs} />
      </div>
      {live && !following && (
        <button type="button" className="log__latest" onClick={() => setFollowing(true)}>
          <ArrowDown size={12} aria-hidden="true" />
          最新へ
        </button>
      )}
      {expanded && <LogDialog logs={logs} onClose={() => setExpanded(false)} />}
    </div>
  );
};
