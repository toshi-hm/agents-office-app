import { useEffect, useId, useState } from 'react';
import type { ChangeSummary, ChangeAction } from '@agents-office-app/domain';
import type { OfficeRepository } from '../../domain/ports/office-repository.ts';
import { describeIgnored } from '../../domain/project/worktree-format.ts';
import { describeError } from '../../domain/shared/error-utils.ts';
import { ConfirmButton } from '../atoms/ConfirmButton.tsx';

/** Colours added and deleted lines, but not the `---` / `+++` header above the first hunk. */
const patchLines = (patch: string) => {
  let inHunk = false;
  return patch.split('\n').map((line) => {
    // One patch can hold two headers: a file that became a symlink is deleted, then added.
    if (line.startsWith('diff --git ')) inHunk = false;
    else if (line.startsWith('@@')) inHunk = true;
    const className = !inHunk
      ? undefined
      : line.startsWith('+')
        ? 'change-preview__added'
        : line.startsWith('-')
          ? 'change-preview__deleted'
          : undefined;
    return { line, className };
  });
};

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
  const previewId = useId();
  useEffect(() => {
    let active = true;
    setCards([]);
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
    const dropPreview = () =>
      setCards((items) =>
        items.map((item) => (item.branch === branch ? { ...item, preview: undefined } : item)),
      );
    // Opening a file or the editor changes nothing, so the diff being read stays (#256).
    const keepsPreview = action === 'open' || action === 'diff';
    if (!keepsPreview) dropPreview();
    try {
      const [updated] = await request(id, {
        branch,
        version,
        action,
        ...(file ? { file } : {}),
        // The confirm button named them, so the server may delete them too.
        ...((action === 'cleanup' || action === 'discard') && ignored?.length
          ? { discardIgnored: true }
          : {}),
      });
      if (updated)
        setCards((items) =>
          items.map((item) => {
            if (item.branch !== branch) return item;
            return keepsPreview && updated.version === version
              ? { ...updated, preview: item.preview }
              : updated;
          }),
        );
    } catch (reason) {
      // A failed version check must not leave an old preview on screen.
      dropPreview();
      setError(describeError(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {cards.map((card, index) => (
        <section className="change-card" key={card.branch}>
          <strong>{card.branch}</strong>
          {card.error ? (
            <div role="alert">
              {card.error}{' '}
              <button type="button" className="button" onClick={() => reload((n) => n + 1)}>
                再読み込み
              </button>
            </div>
          ) : card.resolved ? (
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
                      aria-expanded={Boolean(card.preview)}
                      aria-controls={`${previewId}-${index}`}
                      onClick={() =>
                        card.preview
                          ? setCards((items) =>
                              items.map((item) =>
                                item.branch === card.branch
                                  ? { ...item, preview: undefined }
                                  : item,
                              ),
                            )
                          : void act(card, 'preview')
                      }
                    >
                      {card.preview ? '差分を閉じる' : '差分を見る'}
                    </button>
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
                  confirmLabel={
                    card.ignored?.length
                      ? `${describeIgnored(card.ignored)}も失われます。破棄する`
                      : '作業ツリーと専用ブランチを削除しますか？'
                  }
                  onConfirm={() => void act(card, 'discard')}
                >
                  破棄
                </ConfirmButton>
              </div>
              <div id={`${previewId}-${index}`}>
                {card.preview && (
                  <div className="change-preview" key={card.version}>
                    <p>追加行は +、削除行は - で表示します。</p>
                    {card.preview.truncated && (
                      <p role="status">
                        差分の表示上限（100 ファイル・1 ファイル 32 KiB・合計 256
                        KiB）で省略しました。続きは「差分をエディタで開く」で確認してください。
                      </p>
                    )}
                    {card.preview.files.map(({ file, patch, binary, truncated, undecodable }) => (
                      <details key={file}>
                        <summary>{file}</summary>
                        {undecodable && (
                          <p>
                            UTF-8
                            として読めない文字を含むため、正しく表示できません。「差分をエディタで開く」で確認してください。
                          </p>
                        )}
                        {binary ? (
                          <p>バイナリファイルの差分は表示できません。</p>
                        ) : patch === '' && truncated ? (
                          <p>合計の表示上限に達したため、このファイルの差分は省略しました。</p>
                        ) : (
                          <pre tabIndex={0} aria-label={`${file} の差分`}>
                            <code>
                              {patchLines(patch).map(({ line, className }, lineIndex) => (
                                <span key={lineIndex} className={className}>
                                  {line}
                                  {'\n'}
                                </span>
                              ))}
                            </code>
                          </pre>
                        )}
                        {truncated && patch !== '' && (
                          <p>このファイルの差分は途中で省略しました。</p>
                        )}
                      </details>
                    ))}
                  </div>
                )}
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
