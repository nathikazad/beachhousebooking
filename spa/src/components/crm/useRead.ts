import { useEffect, useRef, useState } from "react";
import { useCrmSession } from "./session";
import { assertCurrentStaff } from "../../utils/lib/crm/reads";

export function useRead<T>(load: (signal: AbortSignal) => Promise<T>, version: number | string = 0) {
  const { recheck, client, staff } = useCrmSession();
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
        // Confirm membership quietly, as Today does. A full staff check hides the
        // whole CRM, so it runs only when the account has actually changed.
        if (data === null || (Array.isArray(data) && !data.length)) await assertCurrentStaff(client, staff.id);
        if (!signal.aborted) setResult({ load, data });
      })
      .catch((error) => {
        // Late data is obsolete, but a denial still matters within this staff tree.
        if (mounted.current && ["42501", "PGRST301", "PGRST303"].includes(error?.code)) void recheck();
        if (!signal.aborted) setResult({ load, failed: true });
      });
    return () => controller.abort();
  }, [load, retry, recheck, version, client, staff.id]);
  return { result: result?.load === load ? result : undefined, reload: () => setRetry((n) => n + 1) };
}
