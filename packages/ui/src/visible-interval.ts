import { useEffect, useRef } from 'react';

/**
 * Runs `fn` every `ms` while the page is visible, and once as soon as it
 * becomes visible again (UI audit A4).
 *
 * Polling went on in a hidden tab all day: a dashboard left open behind other
 * windows asked the gateway every ten seconds for screens nobody was looking
 * at. The latest `fn` is always the one called, so a caller need not memoise it.
 */
export function useVisibleInterval(fn: () => void, ms: number): void {
  const latest = useRef(fn);
  latest.current = fn;

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const startTimer = (): void => { if (timer === null) timer = setInterval(() => latest.current(), ms); };
    const stopTimer = (): void => { if (timer !== null) { clearInterval(timer); timer = null; } };
    const onVisibility = (): void => {
      if (document.hidden) { stopTimer(); return; }
      latest.current();
      startTimer();
    };
    if (!document.hidden) startTimer();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { stopTimer(); document.removeEventListener('visibilitychange', onVisibility); };
  }, [ms]);
}
