import type { Database } from 'bun:sqlite';
import type {
  CreateProjectInput,
  Project,
  ProjectDirectory,
  UpdateProjectInput,
} from '@agents-office-app/domain';
import { inspectDirectory } from '../projects/git.ts';
import { OfficeError, now } from './error.ts';

type ProjectRow = Omit<Project, 'directories' | 'useWorktree'> & {
  directories: string;
  useWorktree: number;
};

const toProject = ({ directories, useWorktree, ...row }: ProjectRow): Project => ({
  ...row,
  directories: JSON.parse(directories) as ProjectDirectory[],
  useWorktree: useWorktree === 1,
});

export const readProjects = (sql: Database): Project[] =>
  sql
    .query<ProjectRow, []>('SELECT * FROM projects ORDER BY createdAt, rowid')
    .all()
    .map(toProject);

const inspectAll = (paths: readonly string[]) =>
  [...new Set(paths.map((path) => path.trim().replace(/(.)\/+$/, '$1')).filter(Boolean))].map(
    inspectDirectory,
  );

export const createProjectQueries = (sql: Database) => {
  const getProject = (id: string) => {
    const row = sql.query<ProjectRow, [string]>('SELECT * FROM projects WHERE id = ?').get(id);
    return row ? toProject(row) : null;
  };
  const requireProject = (id: string) => {
    const project = getProject(id);
    if (!project) throw new OfficeError(404, 'Project not found');
    return project;
  };

  const createProject = (input: CreateProjectInput): Project => {
    const id = crypto.randomUUID();
    const timestamp = now();
    sql.run(
      `INSERT INTO projects (id, name, directories, useWorktree, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.name.trim(),
        JSON.stringify(inspectAll(input.directories ?? [])),
        input.useWorktree ? 1 : 0,
        timestamp,
        timestamp,
      ],
    );
    return requireProject(id);
  };

  /** Folders are looked at again on every save, so a repository set up since then is found. */
  const updateProject = (id: string, input: UpdateProjectInput): Project => {
    const current = requireProject(id);
    const directories = inspectAll(
      input.directories ?? current.directories.map(({ path }) => path),
    );
    sql.run(
      'UPDATE projects SET name = ?, directories = ?, useWorktree = ?, updatedAt = ? WHERE id = ?',
      [
        (input.name ?? current.name).trim(),
        JSON.stringify(directories),
        (input.useWorktree ?? current.useWorktree) ? 1 : 0,
        now(),
        id,
      ],
    );
    return requireProject(id);
  };

  const deleteProject = (id: string) => {
    requireProject(id);
    sql.run('DELETE FROM projects WHERE id = ?', [id]);
  };

  return { getProject, requireProject, createProject, updateProject, deleteProject };
};
