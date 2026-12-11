/** Display formatting for timestamps and local paths. */

export const formatRelativeTime = (iso: string, now: number = Date.now()): string => {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 45) return 'たった今';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}分前`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}時間前`;
  return `${Math.floor(seconds / 86_400)}日前`;
};

export const formatDuration = (milliseconds: number): string => {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours) return `${hours}時間${minutes}分`;
  return minutes ? `${minutes}分${seconds}秒` : `${seconds}秒`;
};

export const formatGigabytes = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;

export const shortenPath = (path: string): string =>
  path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
