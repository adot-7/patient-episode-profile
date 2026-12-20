import { useEffect, useState } from 'react';
import { getUsage } from './api.js';

export default function useUsage(ready) {
  const [usage, setUsage] = useState(null);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    getUsage(controller.signal).then((result) => { if (!controller.signal.aborted) setUsage(result); }).catch(() => {});
    return () => controller.abort();
  }, [ready]);
  return usage;
}
