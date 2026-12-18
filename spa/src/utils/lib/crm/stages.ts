export const OPEN_STAGES = ["new_inquiry", "quote_sent"] as const;
export const dailyStages = [...OPEN_STAGES, "pre_confirmed", "confirmed"] as const;
export const STAGES = [...dailyStages, "lost"] as const;
export const isOpenStage = (stage: string) => OPEN_STAGES.some((value) => value === stage);

// Booking overlays the manual sales stage. The remaining functions stay
// actionable until every function is confirmed.
export function effectiveStage<T extends string>(event: { stage: T; booking_stage?: T | null }) {
  return event.booking_stage ?? event.stage;
}

export function workOpen(event: { stage: string; fully_confirmed?: boolean }) {
  const closed = event.fully_confirmed ?? event.stage === "confirmed";
  return event.stage !== "lost" && !closed;
}

export function needsStageReview(event: { stage: string; manual_stage_unknown?: boolean }) {
  return !!event.manual_stage_unknown && event.stage === "new_inquiry";
}
