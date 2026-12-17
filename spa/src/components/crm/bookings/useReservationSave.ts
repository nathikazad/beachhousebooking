import { useEffect, useRef, useState } from "react";
import type { Decision } from "../../../utils/lib/crm/holds";
import type { Session } from "../follow-ups/model";
import { request, RequestProblem, type Problem } from "./request";

export function problemKind(error: unknown) {
  return error instanceof RequestProblem ? error.kind : "retry";
}

type Recovery = { decision: Decision; step: "check" | "retry" };

export function useReservationSave(session: Session, committed: () => void) {
  const active = useRef<AbortController>();
  const [busy, setBusy] = useState<"saving" | "checking">();
  const [problem, setProblem] = useState<Problem>();
  const [recovery, setRecovery] = useState<Recovery>();
  useEffect(() => () => active.current?.abort(), []);

  async function submit(decision: Decision, checkOnly = false) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setProblem(undefined);
    let checking = checkOnly;
    try {
      if (!checking) {
        setBusy("saving");
        try {
          const result = await request(session, decision, signal);
          if (signal.aborted) return;
          if ("revision" in result) return committed();
        } catch (error) {
          if (signal.aborted) return;
          const kind = problemKind(error);
          if (kind !== "retry" && kind !== "unexpected") throw error;
        }
      }
      // The save may have committed. Only a successful receipt lookup and
      // a fresh server-side review can enable the exact same write again.
      checking = true;
      setBusy("checking");
      const result = await request(session, { action: "reconcile", decision }, signal);
      if (signal.aborted) return;
      if ("revision" in result) return committed();
      if (!("committed" in result)) throw new RequestProblem("retry");
      setRecovery({ decision, step: "retry" });
    } catch (error) {
      if (signal.aborted) return;
      const kind = problemKind(error);
      if (kind === "denied") void session.recheck();
      if (checking && ["session", "retry", "unexpected", "denied"].includes(kind)) {
        setRecovery({ decision, step: "check" });
      } else {
        setRecovery(undefined);
        setProblem(kind);
      }
    } finally {
      active.current = undefined;
      if (!signal.aborted) setBusy(undefined);
    }
  }

  function clear() {
    setProblem(undefined);
    // A newly reviewed selection needs fresh consent. A lost response
    // still has to be checked against its original decision.
    setRecovery((current) => (current?.step === "check" ? current : undefined));
  }
  return { busy, problem, recovery, submit, clear };
}
