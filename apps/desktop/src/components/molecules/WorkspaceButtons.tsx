import { FolderOpen, Terminal } from 'lucide-react';

/** Opens the agent's working folder in macOS apps. */
export const WorkspaceButtons = ({
  path,
  onOpenInFinder,
  onOpenInTerminal,
}: {
  path: string;
  onOpenInFinder: (path: string) => void;
  onOpenInTerminal: (path: string) => void;
}) => (
  <div className="button-row">
    <button
      type="button"
      className="button"
      disabled={!path}
      onClick={() => onOpenInFinder(path)}
    >
      <FolderOpen size={13} aria-hidden="true" />
      Finder
    </button>
    <button
      type="button"
      className="button"
      disabled={!path}
      onClick={() => onOpenInTerminal(path)}
    >
      <Terminal size={13} aria-hidden="true" />
      ターミナル
    </button>
  </div>
);
