export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

export const CONNECTION_LABELS: Readonly<Record<ConnectionState, string>> = {
  connecting: '接続中…',
  live: 'ライブ',
  reconnecting: '再接続中…',
  offline: 'オフライン',
};
