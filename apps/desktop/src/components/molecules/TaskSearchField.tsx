import { Search, X } from 'lucide-react';
import { isClearSearchKey } from '../../domain/shell/shortcuts.ts';
import { IconButton } from '../atoms/IconButton.tsx';

export const TaskSearchField = ({
  query,
  onChange,
}: {
  query: string;
  onChange: (query: string) => void;
}) => (
  <div className="task-search" role="search">
    <Search size={13} className="task-search__icon" aria-hidden="true" />
    <input
      type="search"
      value={query}
      placeholder="題名・内容・担当者で検索"
      aria-label="仕事を検索"
      onChange={(event) => onChange(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (query && isClearSearchKey(event.nativeEvent)) {
          event.stopPropagation();
          onChange('');
        }
      }}
    />
    {query && (
      <IconButton
        className="task-search__clear"
        aria-label="検索をクリア"
        title="クリア"
        onClick={() => onChange('')}
      >
        <X size={12} aria-hidden="true" />
      </IconButton>
    )}
  </div>
);
