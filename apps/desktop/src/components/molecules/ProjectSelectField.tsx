import type { Project } from '@agents-office-app/domain';
import { SelectField } from '../atoms/SelectField.tsx';

/** Which project a request belongs to; hidden while there are none. */
export const ProjectSelectField = ({
  projects,
  value,
  onChange,
}: {
  projects: readonly Project[];
  /** Empty for none. */
  value: string;
  onChange: (projectId: string) => void;
}) =>
  projects.length === 0 && !value ? null : (
    <SelectField label="プロジェクト" value={value} onChange={onChange}>
      <option value="">なし</option>
      {value && !projects.some((project) => project.id === value) && (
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
