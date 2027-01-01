import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CreateWorktreePrInput,
  OpenWorktreeApp,
  Project,
  ProjectWorktree,
} from '@agents-office-app/domain';
import {
  formatWorktreeTime,
  staleMergedWorktrees,
  worktreeDeleteLoss,
} from '../../domain/project/worktree-format.ts';
import type { OfficeRepository } from '../../domain/ports/office-repository.ts';
import { describeError } from '../../domain/shared/error-utils.ts';
import { ConfirmButton } from '../atoms/ConfirmButton.tsx';
import { WorktreeListItem } from '../molecules/WorktreeListItem.tsx';
import { ModalDialog } from './ModalDialog.tsx';

type WorktreeApi = Pick<
  OfficeRepository,
  | 'listProjectWorktrees'
  | 'deleteProjectWorktree'
  | 'openProjectWorktree'
  | 'createProjectWorktreePr'
  | 'cleanupStaleMergedWorktrees'
>;

/** Manages git worktrees created for a project: inspect status, open, push/PR, and delete. */
export const WorktreeModal = ({
  projects,
  initialProjectId,
  focusTarget,
  api,
  onRefreshSnapshot,
  onOpenPr,
  onOpenTask,
  onNotify,
  onClose,
}: {
  projects: readonly Project[];
  initialProjectId: string;
  focusTarget?: string | undefined;
  api: WorktreeApi;
  onRefreshSnapshot: () => Promise<void>;
  /** Opens a PR in the browser; left out where links work by themselves. */
  onOpenPr?: ((url: string) => Promise<unknown>) | undefined;
  onOpenTask: (taskId: string) => void;
  onNotify: (title: string, body?: string) => void;
  onClose: () => void;
}) => {
  const [projectId, setProjectId] = useState(
    () => projects.find((p) => p.id === initialProjectId)?.id ?? projects[0]?.id ?? '',
  );
  const [worktrees, setWorktrees] = useState<ProjectWorktree[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyTarget, setBusyTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prUrls, setPrUrls] = useState<Readonly<Record<string, string>>>({});
  const [staleDays, setStaleDays] = useState(7);
  const [revision, setRevision] = useState(0);
  const shownProjectRef = useRef(projectId);
  const listRef = useRef<HTMLUListElement>(null);

  const selectedProject = projects.find((project) => project.id === projectId) ?? null;

  const reload = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    if (!projectId) {
      setWorktrees([]);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    void api.listProjectWorktrees(projectId).then(
      (items) => {
        if (!active) return;
        setWorktrees(items);
        setLoading(false);
      },
      (reason: unknown) => {
        if (!active) return;
        setError(describeError(reason));
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [api, projectId, revision]);

  const runOnTarget = async <T,>(target: string, work: () => Promise<T>): Promise<T | null> => {
    setBusyTarget(target);
    setError(null);
    try {
      return await work();
    } catch (reason: unknown) {
      setError(describeError(reason));
      return null;
    } finally {
      setBusyTarget(null);
    }
  };

  const handleOpen = (target: string, app: OpenWorktreeApp) => {
    void runOnTarget(target, async () => {
      await api.openProjectWorktree(projectId, target, app);
    });
  };

  const handleCreatePr = async (
    target: string,
    input: Omit<CreateWorktreePrInput, 'target'>,
  ): Promise<boolean> => {
    const result = await runOnTarget(target, () =>
      api.createProjectWorktreePr(projectId, { target, ...input }),
    );
    if (!result) return false;
    setPrUrls((current) => ({ ...current, [target]: result.url }));
    onNotify('PR を作成しました', result.url || result.branch);
    reload();
    return true;
  };

  const handleDelete = async (worktree: ProjectWorktree) => {
    const deleted = await runOnTarget(worktree.target, async () => {
      // The confirm button named what is lost, so the server may go ahead with it (#100).
      await api.deleteProjectWorktree(
        projectId,
        worktree.target,
        worktreeDeleteLoss(worktree) !== null,
      );
      onNotify('worktree を削除しました', worktree.branch);
      await onRefreshSnapshot();
      reload();
      return true;
    });
    if (deleted) return;
    // The server may refuse because the worktree changed after it was listed (#100). Refresh the
    // rows while keeping the error shown, so the next confirm names what the deletion would lose.
    try {
      const items = await api.listProjectWorktrees(projectId);
      // Another project may have been chosen meanwhile (#284).
      if (shownProjectRef.current === projectId) setWorktrees(items);
    } catch {
      // Keep the delete error; the person can still reload by hand.
    }
  };

  const stale = staleMergedWorktrees(worktrees, new Date(), staleDays);
  const keptForIgnored =
    staleMergedWorktrees(
      worktrees.map(({ ignored: _, ...worktree }) => worktree),
      new Date(),
      staleDays,
    ).length - stale.length;

  const handleCleanupStale = async () => {
    const result = await runOnTarget('', () =>
      api.cleanupStaleMergedWorktrees(projectId, staleDays),
    );
    if (!result) return;
    onNotify(
      `古いマージ済み worktree を ${result.deleted.length} 件削除しました`,
      result.skipped.length
        ? `削除できなかったもの: ${result.skipped.map((item) => item.target).join(', ')}`
        : undefined,
    );
    await onRefreshSnapshot();
    reload();
  };

  useEffect(() => {
    if (!focusTarget || loading) return;
    const targetElement = listRef.current?.querySelector<HTMLElement>('[data-highlighted]');
    targetElement?.scrollIntoView({ block: 'nearest' });
  }, [focusTarget, loading, worktrees]);

  const focusMissing =
    Boolean(focusTarget) &&
    projectId === initialProjectId &&
    !loading &&
    !error &&
    !worktrees.some((item) => item.target === focusTarget);

  return (
    <ModalDialog
      title={selectedProject ? `worktree 管理 — ${selectedProject.name}` : 'worktree 管理'}
      submitLabel={loading ? '読み込み中…' : '再読み込み'}
      canSubmit={!loading && busyTarget === null && Boolean(projectId)}
      busy={busyTarget !== null}
      error={error}
      onSubmit={reload}
      onClose={onClose}
    >
      {projects.length > 1 && (
        <div className="field">
          <label htmlFor="worktree-project-select">プロジェクト</label>
          <select
            id="worktree-project-select"
            value={projectId}
            disabled={loading || busyTarget !== null}
            onChange={(event) => {
              setProjectId(event.currentTarget.value);
              shownProjectRef.current = event.currentTarget.value;
              // Another project's rows must not stay under this one's name (#191).
              setWorktrees([]);
            }}
          >
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {focusMissing && (
        <p className="notice">
          選択した依頼の worktree
          はすでに削除されています。再実行する場合は新しく依頼を作り直してください。
        </p>
      )}

      {Boolean(projectId) && !loading && worktrees.length > 0 && (
        <div className="field">
          <label htmlFor="worktree-stale-days">
            古いマージ済み worktree の一括削除（{staleDays} 日以上触っていないもの）
          </label>
          <div className="worktree-item__actions">
            <input
              id="worktree-stale-days"
              type="number"
              min={0}
              max={3650}
              value={staleDays}
              disabled={busyTarget !== null}
              onChange={(event) =>
                setStaleDays(Math.max(0, Number(event.currentTarget.value) || 0))
              }
            />
            <ConfirmButton
              disabled={busyTarget !== null || stale.length === 0}
              confirmLabel={`${stale.length} 件の worktree と専用ブランチを削除しますか？`}
              onConfirm={() => void handleCleanupStale()}
            >
              {stale.length} 件をまとめて削除
            </ConfirmButton>
          </div>
          {keptForIgnored > 0 && (
            <p className="field-hint">
              Git の管理対象外のファイル（node_modules など）が残っている {keptForIgnored}{' '}
              件は、まとめて削除されません。下の一覧から個別に削除できます。
            </p>
          )}
          {stale.length > 0 && (
            <ul className="worktree-list">
              {stale.map((worktree) => (
                <li key={worktree.target} className="worktree-item">
                  <code className="worktree-item__branch">{worktree.branch}</code>{' '}
                  <span className="worktree-item__time">
                    最終活動: {formatWorktreeTime(worktree.lastActivityAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!projectId ? (
        <p className="empty">プロジェクトが選択されていません</p>
      ) : loading && worktrees.length === 0 ? (
        <p className="empty">worktree を読み込み中…</p>
      ) : worktrees.length === 0 ? (
        <p className="empty">管理中の worktree はありません</p>
      ) : (
        <ul ref={listRef} className="worktree-list" aria-label="プロジェクトの worktree 一覧">
          {worktrees.map((worktree) => (
            <WorktreeListItem
              key={worktree.target}
              worktree={worktree}
              highlighted={Boolean(focusTarget && worktree.target === focusTarget)}
              busy={busyTarget !== null}
              prUrl={prUrls[worktree.target]}
              onOpen={(app) => handleOpen(worktree.target, app)}
              onCreatePr={(input) => handleCreatePr(worktree.target, input)}
              onOpenPr={
                onOpenPr && ((url) => void runOnTarget(worktree.target, () => onOpenPr(url)))
              }
              onDelete={() => void handleDelete(worktree)}
              onOpenTask={(taskId) => {
                onClose();
                onOpenTask(taskId);
              }}
            />
          ))}
        </ul>
      )}
    </ModalDialog>
  );
};
