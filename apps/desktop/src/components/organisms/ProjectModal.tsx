import { useRef, useState } from 'react';
import { FolderSearch, GitBranch, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { CreateProjectInput, Project, UpdateProjectInput } from '@agents-office-app/domain';
import { useDialogForm } from '../../application/hooks/useDialogForm.ts';
import { describeDirectory } from '../../domain/project/project-format.ts';
import { ConfirmButton } from '../atoms/ConfirmButton.tsx';
import { IconButton } from '../atoms/IconButton.tsx';
import { TextField } from '../atoms/TextField.tsx';
import { ModalDialog } from './ModalDialog.tsx';

type ProjectForm = Readonly<{ name: string; directories: readonly string[]; useWorktree: boolean }>;

const EMPTY: ProjectForm = { name: '', directories: [], useWorktree: false };

const formFromProject = (project: Project): ProjectForm => ({
  name: project.name,
  directories: project.directories.map(({ path }) => path),
  useWorktree: project.useWorktree,
});

const isSameForm = (a: ProjectForm, b: ProjectForm): boolean =>
  a.name === b.name &&
  a.useWorktree === b.useWorktree &&
  a.directories.join('\0') === b.directories.join('\0');

/** Lists the projects and adds or edits one: a name and the folders requests may change. */
export const ProjectModal = ({
  projects,
  canBrowse,
  onPickDirectory,
  onCreate,
  onUpdate,
  onDelete,
  onOpenWorktrees,
  onClose,
}: {
  projects: readonly Project[];
  canBrowse: boolean;
  onPickDirectory: (current: string) => Promise<string | null>;
  onCreate: (input: CreateProjectInput) => Promise<void>;
  onUpdate: (id: string, input: UpdateProjectInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onOpenWorktrees?: (projectId: string) => void;
  onClose: () => void;
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ProjectForm>(EMPTY);
  const [draft, setDraft] = useState('');
  // The dialog stays open after saving, so it keeps its own busy state (the hook's stays set).
  const [busy, setBusy] = useState(false);
  const { error, submit, browse } = useDialogForm(onPickDirectory);
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    void submit(action).finally(() => setBusy(false));
  };

  const addDirectory = (path: string) => {
    const trimmed = path.trim();
    if (!trimmed) return;
    setForm((current) =>
      current.directories.includes(trimmed)
        ? current
        : { ...current, directories: [...current.directories, trimmed] },
    );
    setDraft('');
  };
  /** A new project being written, kept while an existing one is edited. */
  const newDraft = useRef({ form: EMPTY, directory: '' });
  const startEditing = (project: Project) => {
    if (editingId === project.id) return stopEditing();
    if (editingId === null) newDraft.current = { form, directory: draft };
    setEditingId(project.id);
    // A path typed for another project must not end up in this one.
    setDraft('');
    setForm(formFromProject(project));
  };
  const edited = projects.find(({ id }) => id === editingId);
  /** Opening the worktrees replaces this dialog, and with it everything typed here. */
  const hasDraft =
    Boolean(draft.trim() || newDraft.current.directory.trim()) ||
    !isSameForm(newDraft.current.form, EMPTY) ||
    !isSameForm(form, edited ? formFromProject(edited) : EMPTY);
  const stopEditing = () => {
    setEditingId(null);
    setForm(newDraft.current.form);
    setDraft(newDraft.current.directory);
    newDraft.current = { form: EMPTY, directory: '' };
  };
  const save = () =>
    run(async () => {
      // A path typed but not yet added still counts.
      const directories = draft.trim() ? [...form.directories, draft.trim()] : form.directories;
      const input = { ...form, name: form.name.trim(), directories };
      if (editingId) await onUpdate(editingId, input);
      else await onCreate(input);
      stopEditing();
    });

  return (
    <ModalDialog
      title="プロジェクト"
      submitLabel={busy ? '保存中…' : editingId ? '変更を保存' : '追加する'}
      canSubmit={!busy && Boolean(form.name.trim())}
      busy={busy}
      error={error}
      onSubmit={save}
      onClose={onClose}
    >
      <p className="field-hint">
        依頼で使うフォルダをまとめます。選んだフォルダの中は、社員が確認なしで変更します。
        フォルダを選ばないプロジェクトでは、社員の作業フォルダを使い、ほかの場所のファイルも扱えます。
      </p>
      {projects.length === 0 ? (
        <p className="empty">まだプロジェクトはありません</p>
      ) : (
        <ul className="schedule-list" aria-label="登録済みのプロジェクト">
          {projects.map((project) => (
            <li
              key={project.id}
              className="schedule-item"
              data-editing={editingId === project.id || undefined}
            >
              <div className="schedule-item__main">
                <span className="schedule-item__title">{project.name}</span>
                {project.directories.length === 0 ? (
                  <span className="schedule-item__meta">フォルダなし</span>
                ) : (
                  project.directories.map((directory) => (
                    <span key={directory.path} className="schedule-item__meta">
                      {describeDirectory(directory, project.useWorktree)}
                    </span>
                  ))
                )}
              </div>
              <div className="schedule-item__actions">
                {onOpenWorktrees &&
                  project.directories.some((directory) => directory.git) &&
                  (hasDraft ? (
                    <ConfirmButton
                      confirmLabel="書きかけを破棄して開く"
                      disabled={busy}
                      className="icon-button"
                      onConfirm={() => onOpenWorktrees(project.id)}
                    >
                      <GitBranch
                        size={13}
                        role="img"
                        aria-label={`「${project.name}」の worktree を管理`}
                      />
                    </ConfirmButton>
                  ) : (
                    <IconButton
                      aria-label={`「${project.name}」の worktree を管理`}
                      title="worktree 管理"
                      disabled={busy}
                      onClick={() => onOpenWorktrees(project.id)}
                    >
                      <GitBranch size={13} aria-hidden="true" />
                    </IconButton>
                  ))}
                <IconButton
                  aria-label={`「${project.name}」を編集`}
                  title="編集"
                  aria-pressed={editingId === project.id}
                  disabled={busy}
                  onClick={() => startEditing(project)}
                >
                  <Pencil size={13} aria-hidden="true" />
                </IconButton>
                <ConfirmButton
                  confirmLabel="削除する"
                  disabled={busy}
                  className="icon-button"
                  onConfirm={() =>
                    run(async () => {
                      await onDelete(project.id);
                      if (editingId === project.id) stopEditing();
                    })
                  }
                >
                  <Trash2 size={13} role="img" aria-label={`「${project.name}」を削除`} />
                </ConfirmButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="schedule-form" disabled={busy}>
        <legend>{editingId ? 'プロジェクトを編集' : '新しいプロジェクト'}</legend>
        <TextField
          label="名前"
          data-autofocus
          value={form.name}
          maxLength={100}
          placeholder="例: agents-office"
          onChange={(name) => setForm((current) => ({ ...current, name }))}
        />
        {form.directories.length > 0 && (
          <ul className="schedule-list" aria-label="選んだフォルダ">
            {form.directories.map((path) => (
              <li key={path} className="schedule-item">
                <span className="schedule-item__main schedule-item__meta">{path}</span>
                <IconButton
                  aria-label={`${path} を外す`}
                  title="外す"
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      directories: current.directories.filter((other) => other !== path),
                    }))
                  }
                >
                  <X size={13} aria-hidden="true" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        <div className="field">
          <label htmlFor="project-directory">フォルダ（省略可・複数可）</label>
          <div className="field__with-button">
            <input
              id="project-directory"
              type="text"
              value={draft}
              placeholder="/Users/…/repo"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
            <button
              type="button"
              className="button"
              disabled={!draft.trim()}
              onClick={() => addDirectory(draft)}
            >
              <Plus size={14} aria-hidden="true" />
              追加
            </button>
            <button
              type="button"
              className="button"
              disabled={!canBrowse}
              title={
                canBrowse ? 'フォルダを選ぶ' : 'フォルダ選択はデスクトップアプリで利用できます'
              }
              onClick={() => browse(draft, addDirectory)}
            >
              <FolderSearch size={14} aria-hidden="true" />
              選択…
            </button>
          </div>
        </div>
        <label className="file-access__switch">
          <input
            type="checkbox"
            checked={form.useWorktree}
            onChange={(event) => {
              // Read now: React clears currentTarget before the updater runs.
              const useWorktree = event.currentTarget.checked;
              setForm((current) => ({ ...current, useWorktree }));
            }}
          />
          Git のフォルダは、依頼ごとに worktree を作って作業する
        </label>
        <p className="field-hint">
          worktree は ~/.agents-office/worktrees に新しいブランチ（agents-office/…）で作ります。
          元のフォルダは変更されません。Git でないフォルダはそのまま使います。
        </p>
        {editingId && (
          <div className="button-row">
            <button type="button" className="button button--quiet" onClick={stopEditing}>
              編集をやめる
            </button>
          </div>
        )}
      </fieldset>
    </ModalDialog>
  );
};
