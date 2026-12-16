import { useEffect, useState } from "react";
import { useCrmSession } from "./session";

export function useRead<T>(load: () => Promise<T>) {
  const { recheck } = useCrmSession();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<
    { load: typeof load; data: T } | { load: typeof load; failed: true }
  >();
  useEffect(() => {
    let current = true;
    setResult(undefined);
    load()
      .then((data) => {
        if (current) setResult({ load, data });
      })
      .catch((error) => {
        if (!current) return;
        if (["42501", "PGRST301", "PGRST303"].includes(error?.code)) recheck();
        setResult({ load, failed: true });
      });
    return () => {
      current = false;
    };
  }, [load, retry, recheck]);
  return { result: result?.load === load ? result : undefined, reload: () => setRetry((n) => n + 1) };
}
