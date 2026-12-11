import { NoticeCard } from './NoticeCard.tsx';

/** Offers a newer version of the app, then shows how its installation is going. */
export const UpdateNotice = ({
  version,
  phase,
  percent,
  onInstall,
  onRestart,
  onDismiss,
}: {
  version: string;
  phase: 'available' | 'downloading' | 'installed';
  percent: number;
  onInstall: () => void;
  onRestart: () => void;
  onDismiss: () => void;
}) => {
  if (phase === 'downloading') {
    return (
      <NoticeCard title={`バージョン ${version} に更新中…`} percent={percent}>
        終わると、アプリを自動で再起動します。
      </NoticeCard>
    );
  }
  if (phase === 'installed') {
    return (
      <NoticeCard
        title="更新の準備ができました"
        actions={
          <button type="button" className="button" onClick={onRestart}>
            今すぐ再起動
          </button>
        }
      >
        実行中の仕事や入力中の画面が終わると、自動で再起動します。今すぐ再起動すると、実行中の仕事は止まります。
      </NoticeCard>
    );
  }
  return (
    <NoticeCard
      title="新しいバージョンがあります"
      actions={
        <>
          <button type="button" className="button button--quiet" onClick={onDismiss}>
            あとで
          </button>
          <button type="button" className="button button--primary" onClick={onInstall}>
            アップデート
          </button>
        </>
      }
    >
      バージョン {version} に更新できます。終わると、アプリを自動で再起動します。
    </NoticeCard>
  );
};
