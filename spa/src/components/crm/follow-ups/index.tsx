import React from "react";
import { useCrmSession } from "../session";
import { EventSteps, type StepsProps } from "./EventSteps";

export type { EditingState } from "./Editor";

export function NextSteps(props: StepsProps) {
  return <EventSteps {...props} session={useCrmSession()} />;
}
