import type { OfficeSnapshot } from '@agents-office-app/domain';
import { useState } from 'react';
import { buildDailyReport, dailyReportMarkdown } from '../../domain/task/daily-report.ts';
import { Markdown } from '../atoms/Markdown.tsx';
import { ModalDialog } from './ModalDialog.tsx';

export const DailyReportModal = ({
  snapshot,
  onClose,
}: {
  snapshot: OfficeSnapshot;
  onClose: () => void;
}) => {
  const [day, setDay] = useState(() => new Date());
  const [copied, setCopied] = useState('');
  const [error, setError] = useState<string | null>(null);
  const text = dailyReportMarkdown(buildDailyReport(snapshot, day));
  const move = (step: number) => {
    setDay(new Date(day.getFullYear(), day.getMonth(), day.getDate() + step));
    setError(null);
    setCopied('');
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setError(null);
    } catch {
      setCopied('');
      setError('日報をコピーできませんでした。');
    }
  };
  return (
    <ModalDialog
      title="日報"
      submitLabel={copied === text ? 'コピーしました' : 'Markdown をコピー'}
      canSubmit
      error={error}
      onSubmit={() => void copy()}
      onClose={onClose}
    >
      <div>
        <button type="button" className="button" onClick={() => move(-1)}>
          前日
        </button>{' '}
        <button type="button" className="button" onClick={() => move(1)}>
          翌日
        </button>
      </div>
      <Markdown text={text} />
    </ModalDialog>
  );
};
