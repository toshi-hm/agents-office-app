import { useState } from 'react';
import { Code2, ExternalLink, FolderOpen, GitPullRequest, Trash2 } from 'lucide-react';
import type {
  CreateWorktreePrInput,
  OpenWorktreeApp,
  ProjectWorktree,
} from '@agents-office-app/domain';
import {
  defaultWorktreePrTitle,
  formatAheadBehind,
  formatWorktreeTime,
  worktreeDeleteLoss,
} from '../../domain/project/worktree-format.ts';
import { shortenPath } from '../../domain/shared/format-utils.ts';
import { ConfirmButton } from '../atoms/ConfirmButton.tsx';
import { TaskStatusBadge } from '../atoms/TaskStatusBadge.tsx';

const prDisabledReason = (worktree: ProjectWorktree): string | null => {
  if (worktree.otherProject?.name) {
    return `別プロジェクト「${worktree.otherProject.name}」の worktree のため PR を作成できません`;
  }
  if (!worktree.github) return 'GitHub リポジトリではないため PR を作成できません';
  if (worktree.inUse) return '進行中の依頼が使用しているため PR を作成できません';
  if (worktree.dirty) return '未コミットの変更があるため、先にコミットしてください';
  if (worktree.original && worktree.ahead === 0) {
    return `${worktree.original} より先のコミットがないため PR を作成できません`;
  }
  return null;
};

/** One row in a project's worktree manager with open, PR creation, and confirmed delete actions. */
export const WorktreeListItem = ({
  worktree,
  highlighted,
  busy,
  prUrl,
  defaultPrOpen = false,
  onOpen,
  onCreatePr,
  onOpenPr,
  onDelete,
  onOpenTask,
}: {
  worktree: ProjectWorktree;
  highlighted: boolean;
  busy: boolean;
  prUrl?: string | undefined;
  defaultPrOpen?: boolean;
  onOpen: (app: OpenWorktreeApp) => void;
  onCreatePr: (input: Omit<CreateWorktreePrInput, 'target'>) => Promise<boolean>;
  /** Opens the PR in the browser. The app window follows no links itself; a browser does. */
  onOpenPr?: ((url: string) => void) | undefined;
  onDelete: () => void;
  onOpenTask: (taskId: string) => void;
}) => {
  const [prOpen, setPrOpen] = useState(defaultPrOpen);
  const [title, setTitle] = useState(() => defaultWorktreePrTitle(worktree));
  const [body, setBody] = useState('');
  const [draft, setDraft] = useState(false);
  const prBlockReason = prDisabledReason(worktree);
  const deleteLoss = worktreeDeleteLoss(worktree);
  const otherProjectName = worktree.otherProject?.name ?? null;
  const deleteBlockReason = otherProjectName
    ? `別プロジェクト「${otherProjectName}」の worktree のため削除できません`
    : worktree.inUse
      ? '進行中の依頼が使用しているため削除できません'
      : null;

  const togglePrForm = () => {
    if (!prOpen) {
      setTitle(defaultWorktreePrTitle(worktree));
      setBody('');
      setDraft(false);
    }
    setPrOpen((open) => !open);
  };

  const submitPr = async () => {
    const ok = await onCreatePr({
      title: title.trim() || defaultWorktreePrTitle(worktree),
      ...(body.trim() ? { body: body.trim() } : {}),
      draft,
    });
    if (ok) setPrOpen(false);
  };

  return (
    <li
      className="worktree-item"
      data-highlighted={highlighted || undefined}
      data-target={worktree.target}
    >
      <div className="worktree-item__head">
        <div className="worktree-item__title-group">
          <code className="worktree-item__branch">{worktree.branch}</code>
          {worktree.otherProject && (
            <span
              className="chip"
              data-activity={worktree.otherProject.name ? 'external' : undefined}
            >
              {worktree.otherProject.name
                ? `別プロジェクト: ${worktree.otherProject.name}`
                : '削除済みプロジェクト'}
            </span>
          )}
          {worktree.inUse && (
            <span className="chip" data-status="running">
              使用中
            </span>
          )}
          <span className="chip" data-status={worktree.dirty ? 'waiting_approval' : undefined}>
            {worktree.dirty
              ? '未コミットの変更あり'
              : worktree.resolved === 'merge' && worktree.ahead === 0
                ? 'マージ済み'
                : '未コミットなし'}
          </span>
        </div>
        <span className="worktree-item__time">作成: {formatWorktreeTime(worktree.createdAt)}</span>
      </div>

      <div className="worktree-item__meta">
        <span>{formatAheadBehind(worktree.original, worktree.ahead, worktree.behind)}</span>
        <span className="worktree-item__path" title={worktree.target}>
          {shortenPath(worktree.target)}
        </span>
      </div>

      <div className="worktree-item__tasks">
        {worktree.tasks.length === 0 ? (
          <span className="worktree-item__meta">紐づく依頼なし</span>
        ) : (
          worktree.tasks.map((linked) => (
            <button
              key={linked.id}
              type="button"
              className="link worktree-item__task-link"
              disabled={busy}
              onClick={() => onOpenTask(linked.id)}
            >
              <TaskStatusBadge status={linked.status} />
              <span>{linked.title}</span>
            </button>
          ))
        )}
      </div>

      <div className="worktree-item__actions">
        <button type="button" className="button" disabled={busy} onClick={() => onOpen('finder')}>
          <FolderOpen size={13} aria-hidden="true" />
          Finder
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => onOpen('editor')}>
          <Code2 size={13} aria-hidden="true" />
          エディタ
        </button>
        {worktree.github && (
          <button
            type="button"
            className="button"
            disabled={busy || Boolean(prBlockReason)}
            title={prBlockReason ?? 'ブランチを push して GitHub の PR を作成します'}
            onClick={togglePrForm}
          >
            <GitPullRequest size={13} aria-hidden="true" />
            PR を作成
          </button>
        )}
        <ConfirmButton
          confirmLabel={
            deleteLoss ? `${deleteLoss}も失われます。削除する` : 'worktree とブランチを削除'
          }
          disabled={busy || Boolean(deleteBlockReason)}
          title={
            deleteBlockReason ??
            (deleteLoss
              ? `worktree と専用ブランチを削除します（${deleteLoss}も失われます）`
              : 'worktree と専用ブランチを削除します')
          }
          onConfirm={onDelete}
        >
          <Trash2 size={13} aria-hidden="true" />
          削除
        </ConfirmButton>
      </div>

      {prOpen && (
        <div className="worktree-pr-form">
          {!worktree.original && (
            <p className="field-hint">ベースブランチは GitHub の既定ブランチになります</p>
          )}
          <div className="field">
            <label htmlFor={`pr-title-${worktree.branch}`}>PR タイトル</label>
            <input
              id={`pr-title-${worktree.branch}`}
              type="text"
              value={title}
              maxLength={200}
              disabled={busy}
              onChange={(event) => setTitle(event.currentTarget.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`pr-body-${worktree.branch}`}>説明（任意）</label>
            <textarea
              id={`pr-body-${worktree.branch}`}
              rows={2}
              value={body}
              disabled={busy}
              placeholder="PR の概要を入力"
              onChange={(event) => setBody(event.currentTarget.value)}
            />
          </div>
          <label className="file-access__switch">
            <input
              type="checkbox"
              checked={draft}
              disabled={busy}
              onChange={(event) => setDraft(event.currentTarget.checked)}
            />
            ドラフト PR として作成する
          </label>
          <div className="worktree-item__actions">
            <button
              type="button"
              className="button button--primary"
              disabled={busy || !title.trim()}
              onClick={() => void submitPr()}
            >
              {busy ? '作成中…' : 'push して PR を作成'}
            </button>
            <button
              type="button"
              className="button button--quiet"
              disabled={busy}
              onClick={() => setPrOpen(false)}
            >
              キャンセル
            </button>
          </div>
        </div>
      )}

      {prUrl && (
        <p className="worktree-item__pr-result">
          PR を作成しました:{' '}
          <a
            href={prUrl}
            target="_blank"
            rel="noreferrer"
            className="link"
            onClick={(event) => {
              if (!onOpenPr) return;
              event.preventDefault();
              onOpenPr(prUrl);
            }}
          >
            {prUrl}
            <ExternalLink size={11} aria-hidden="true" />
          </a>
        </p>
      )}
    </li>
  );
};
