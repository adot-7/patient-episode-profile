import { useEffect, useState } from 'react';

export default function useElapsedSeconds(active, resetKey) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    if (!active) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [active, resetKey]);
  return active ? elapsed : 0;
}
