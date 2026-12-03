import { useCallback, useState } from 'react';
import type { FileAccessArea } from '@agents-office-app/domain';
import { describeError } from '../../domain/shared/error-utils.ts';

/** Manages macOS file-access probe and System Settings invocation for the Settings organism. */
export const useFileAccessCheck = (
  onCheck: () => Promise<readonly FileAccessArea[]>,
  onOpenSettings: () => Promise<unknown>,
) => {
  const [areas, setAreas] = useState<readonly FileAccessArea[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState('');

  const check = useCallback(async () => {
    setChecking(true);
    setFailure('');
    try {
      setAreas(await onCheck());
    } catch (error) {
      setFailure(describeError(error));
    } finally {
      setChecking(false);
    }
  }, [onCheck]);

  const openSettings = useCallback(async () => {
    setFailure('');
    try {
      await onOpenSettings();
    } catch (error) {
      setFailure(
        `システム設定を開けませんでした。「プライバシーとセキュリティ」を手動で開いてください。（${describeError(error)}）`,
      );
    }
  }, [onOpenSettings]);

  return { areas, checking, failure, check, openSettings };
};
