import type { LossCommand } from "../../../utils/lib/crm/outcomes";
import type { useCrmSession } from "../session";

type Session = Pick<ReturnType<typeof useCrmSession>, "client" | "staff">;
export type Attempt = { controller: AbortController; posted: boolean };
export type OpenStageCommand = {
  event_id: string;
  revision: number;
  stage: "new_inquiry" | "quote_sent";
  request_id: string;
  assign_to_me?: true;
};
type Confirmation = "saved" | "replayed";
export type DecisionChange = Confirmation | "refresh";
type Result = Confirmation | "uncertain" | "unavailable" | "denied" | "invalid" | "stale";

export async function submitDecision(
  { client, staff }: Session,
  {
    endpoint,
    command,
  }:
    | { endpoint: "/api/crm/open-stage"; command: OpenStageCommand }
    | { endpoint: "/api/crm/outcomes"; command: LossCommand },
  attempt: Attempt,
): Promise<Result> {
  const { controller } = attempt;
  const { signal } = controller;
  async function request(): Promise<Result> {
    const {
      data: { session },
      error,
    } = await client.auth.getSession();
    // Session lookup cannot be cancelled. A late answer must never start a write.
    signal.throwIfAborted();
    if (error || !session || session.user.id !== staff.auth_user_id) return "denied";
    attempt.posted = true;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(command),
      signal,
    });
    if (response.status === 401 || response.status === 403) return "denied";
    const body = await response.json();
    if (response.ok && typeof body?.id === "string") return body.replayed === true ? "replayed" : "saved";
    if (response.status === 409) return "stale";
    if (response.status === 400 && body?.kind === "invalid") return "invalid";
    return "uncertain";
  }
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    });
    return await Promise.race([request(), aborted]);
  } catch {
    return attempt.posted ? "uncertain" : "unavailable";
  } finally {
    clearTimeout(timer);
  }
}
