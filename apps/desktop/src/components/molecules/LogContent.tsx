import type { ExecutionLog } from '@agents-office-app/domain';
import { toLogSegments } from '../../domain/conversation/log-segments.ts';
import { Markdown } from '../atoms/Markdown.tsx';

/** Answers (stdout) as rich text; progress and errors as plain terminal lines. */
export const LogContent = ({ logs }: { logs: readonly ExecutionLog[] }) =>
  logs.length === 0 ? (
    <p className="log__empty">まだ出力はありません</p>
  ) : (
    <>
      {toLogSegments(logs).map((segment) =>
        segment.stream === 'stdout' ? (
          <Markdown key={segment.key} text={segment.text} />
        ) : (
          <pre key={segment.key} className="log__line" data-stream={segment.stream}>
            {segment.text.replace(/\n$/, '')}
          </pre>
        ),
      )}
    </>
  );
