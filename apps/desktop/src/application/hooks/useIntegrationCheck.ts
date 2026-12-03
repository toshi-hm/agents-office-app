import { useCallback, useEffect, useState } from 'react';
import type { IntegrationReport } from '@agents-office-app/domain';
import { describeError } from '../../domain/shared/error-utils.ts';

/** Loads and refreshes external CLI integration status for the Settings organism. */
export const useIntegrationCheck = (
  onLoad: () => Promise<IntegrationReport | null>,
  onCheck: () => Promise<IntegrationReport>,
) => {
  const [report, setReport] = useState<IntegrationReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    let active = true;
    onLoad().then(
      (value) => active && setReport(value),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [onLoad]);

  const check = useCallback(async () => {
    setChecking(true);
    setFailure('');
    try {
      setReport(await onCheck());
    } catch (error) {
      setFailure(describeError(error));
    } finally {
      setChecking(false);
    }
  }, [onCheck]);

  return { report, checking, failure, check };
};
