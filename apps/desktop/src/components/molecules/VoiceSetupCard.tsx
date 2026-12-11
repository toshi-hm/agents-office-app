import type { VoiceStatus } from '@agents-office-app/domain';
import { formatGigabytes } from '../../domain/shared/format-utils.ts';
import { NoticeCard } from './NoticeCard.tsx';

/** The top layer keeps the card above a dialog while its buttons stay in that dialog's tab order. */
const showOnTop = (element: HTMLDivElement | null) => element?.showPopover?.();

/** Asks before downloading speech recognition, then shows how far it has come. */
export const VoiceSetupCard = ({
  status: { state, receivedBytes, totalBytes, error },
  onInstall,
  onCancel,
  onClose,
}: {
  status: VoiceStatus;
  onInstall: () => void;
  onCancel: () => void;
  onClose: () => void;
}) => {
  const installing = state === 'installing';
  return (
    <div ref={showOnTop} popover="manual" className="notice-layer">
      <NoticeCard
        title={installing ? '音声認識をダウンロード中…' : '音声入力の準備'}
        percent={installing ? (receivedBytes / totalBytes) * 100 : undefined}
        actions={
          <>
            <button
              type="button"
              className="button button--quiet"
              onClick={installing ? onCancel : onClose}
            >
              {installing ? '中止' : 'あとで'}
            </button>
            {installing ? (
              <button type="button" className="button" onClick={onClose}>
                閉じて続ける
              </button>
            ) : (
              <button type="button" className="button button--primary" onClick={onInstall}>
                {receivedBytes > 0 ? '続きをダウンロード' : 'ダウンロード'}
              </button>
            )}
          </>
        }
      >
        {installing
          ? `${formatGigabytes(receivedBytes)} / ${formatGigabytes(totalBytes)}`
          : `初回だけ、音声認識のモデル（約${formatGigabytes(totalBytes)}）をダウンロードします。声はこの Mac の中だけで文字に変換します。`}
        {error && <p className="notice notice--error">{error}</p>}
      </NoticeCard>
    </div>
  );
};
