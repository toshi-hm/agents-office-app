import { useEffect, useState } from 'react';
import type { ChangeSummary, ChangeAction } from '@agents-office-app/domain';
import type { OfficeRepository } from '../../domain/ports/office-repository.ts';
import { describeIgnored } from '../../domain/project/worktree-format.ts';
import { describeError } from '../../domain/shared/error-utils.ts';
import { ConfirmButton } from '../atoms/ConfirmButton.tsx';

export const ChangeCards = ({
  id,
  request,
}: {
  id: string;
  request: OfficeRepository['taskChanges'];
}) => {
  const [cards, setCards] = useState<ChangeSummary[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    void request(id).then(
      (data) => {
        if (active) setCards(data);
      },
      (reason: unknown) => {
        if (active) setError(describeError(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [id, request, revision]);
  const act = async (
    { branch, version, ignored }: ChangeSummary,
    action: ChangeAction['action'],
    file?: string,
  ) => {
    setBusy(true);
    setError('');
    try {
      const [updated] = await request(id, {
        branch,
        version,
        action,
        ...(file ? { file } : {}),
        // The confirm button named them, so the server may delete them too.
        ...(action === 'cleanup' && ignored?.length ? { discardIgnored: true } : {}),
      });
      if (updated)
        setCards((items) => items.map((item) => (item.branch === branch ? updated : item)));
    } catch (reason) {
      setError(describeError(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {cards.map((card) => (
        <section className="change-card" key={card.branch}>
          <strong>{card.branch}</strong>
          {card.resolved ? (
            <>
              <p>
                {card.resolved === 'merge'
                  ? card.original + ' にマージしました'
                  : '作業ツリーとブランチを破棄しました'}
              </p>
              {card.resolved === 'merge' &&
                (card.worktreeDeleted ? (
                  <p>worktree を削除しました</p>
                ) : (
                  (card.canCleanup || Boolean(card.ignored?.length)) && (
                    <ConfirmButton
                      disabled={busy}
                      confirmLabel={
                        card.ignored?.length
                          ? `${describeIgnored(card.ignored)}も失われます。削除する`
                          : 'worktree と専用ブランチを削除しますか？'
                      }
                      onConfirm={() => void act(card, 'cleanup')}
                    >
                      worktree を削除
                    </ConfirmButton>
                  )
                ))}
            </>
          ) : (
            <>
              <div>
                変更 {card.files.length} ファイル　追加 +{card.additions} 行　削除 −{card.deletions}{' '}
                行
              </div>
              {card.files.map((file) => (
                <button
                  type="button"
                  key={file}
                  className="change-file"
                  disabled={busy}
                  onClick={() => void act(card, 'open', file)}
                >
                  {file}
                </button>
              ))}
              <div className="change-actions">
                {card.files.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="button"
                      disabled={busy}
                      onClick={() => void act(card, 'diff')}
                    >
                      差分をエディタで開く
                    </button>
                    {card.original && (
                      <ConfirmButton
                        className="button button--primary"
                        disabled={busy}
                        confirmLabel={card.original + ' にマージしますか？'}
                        onConfirm={() => void act(card, 'merge')}
                      >
                        元のブランチへマージ
                      </ConfirmButton>
                    )}
                  </>
                )}
                <ConfirmButton
                  disabled={busy}
                  confirmLabel="作業ツリーと専用ブランチを削除しますか？"
                  onConfirm={() => void act(card, 'discard')}
                >
                  破棄
                </ConfirmButton>
              </div>
            </>
          )}
        </section>
      ))}
      {error && (
        <div role="alert">
          {error}{' '}
          <button type="button" className="button" onClick={() => reload((n) => n + 1)}>
            再読み込み
          </button>
        </div>
      )}
    </>
  );
};
