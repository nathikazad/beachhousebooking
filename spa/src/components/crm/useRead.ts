import { useEffect, useRef, useState } from "react";
import { useCrmSession } from "./session";

export function useRead<T>(load: (signal: AbortSignal) => Promise<T>, version: number | string = 0) {
  const { recheck } = useCrmSession();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<
    { load: typeof load; data: T } | { load: typeof load; failed: true }
  >();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setResult(undefined);
    load(signal)
      .then(async (data) => {
        if (signal.aborted) return;
        // RLS hides rows from revoked accounts without raising a permission error.
        if ((data === null || (Array.isArray(data) && !data.length)) && !(await recheck())) {
          if (!signal.aborted) setResult({ load, failed: true });
          return;
        }
        if (!signal.aborted) setResult({ load, data });
      })
      .catch((error) => {
        // Late data is obsolete, but a denial still matters within this staff tree.
        if (mounted.current && ["42501", "PGRST301", "PGRST303"].includes(error?.code)) void recheck();
        if (!signal.aborted) setResult({ load, failed: true });
      });
    return () => controller.abort();
  }, [load, retry, recheck, version]);
  return { result: result?.load === load ? result : undefined, reload: () => setRetry((n) => n + 1) };
}
