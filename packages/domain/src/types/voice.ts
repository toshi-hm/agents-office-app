/** Whether speech recognition is on this Mac, and how far its download has come. */
export type VoiceStatus = Readonly<{
  state: 'missing' | 'installing' | 'ready';
  receivedBytes: number;
  totalBytes: number;
  /** Why the last download stopped, or null. */
  error: string | null;
}>;
