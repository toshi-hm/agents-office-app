import type { Project } from '@agents-office-app/domain';
import { SelectField } from '../atoms/SelectField.tsx';

/**
 * Which project a request belongs to; hidden while there are none. A chosen project that has been
 * deleted stays visible, so that it is not taken for none.
 */
export const ProjectSelectField = ({
  projects,
  value,
  onChange,
}: {
  projects: readonly Project[];
  /** Empty for none. */
  value: string;
  onChange: (projectId: string) => void;
}) => {
  const deleted = value !== '' && !projects.some(({ id }) => id === value);
  return projects.length === 0 && !deleted ? null : (
    <SelectField label="プロジェクト" value={value} onChange={onChange}>
      <option value="">なし</option>
      {deleted && (
        <option value={value} disabled>
          削除されたプロジェクト（選び直してください）
        </option>
      )}
      {projects.map((project) => (
        <option key={project.id} value={project.id}>
          {project.name}
          {project.directories.length ? `（フォルダ ${project.directories.length}）` : ''}
        </option>
      ))}
    </SelectField>
  );
};
