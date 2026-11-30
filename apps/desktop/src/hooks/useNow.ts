import { useEffect, useState } from 'react';

/** The current time, refreshed every `intervalMs` (a second by default) while `ticking`. */
export const useNow = (ticking: boolean, intervalMs = 1000): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [ticking, intervalMs]);
  return now;
};
