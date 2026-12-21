import type { GitVersionStatus } from '@agents-office-app/domain';

/**
 * Returns Japanese guidance when the installed git is missing or older than required,
 * or null when git meets requirements (or was not reported by an older server).
 */
export const getGitVersionWarning = (git: GitVersionStatus | undefined): string | null => {
  if (!git || git.supported) return null;
  if (git.version) {
    return (
      `Git のバージョンが古いため（現在: ${git.version} / 推奨: ${git.requiredVersion} 以上）、` +
      'worktree や変更の確認機能が正しく動かない場合があります。' +
      'Homebrew（brew install git）や Xcode Command Line Tools で Git を更新してください。'
    );
  }
  return (
    `Git が見つからないか、バージョンを確認できませんでした（推奨: ${git.requiredVersion} 以上）。` +
    'worktree や変更の確認機能を使うには、Git をインストールしてください。'
  );
};
