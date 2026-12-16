import React from "react";
import { useCrmSession } from "../session";
import { EventSteps, type StepsProps } from "./EventSteps";

export function NextSteps(props: StepsProps) {
  return <EventSteps {...props} session={useCrmSession()} />;
}
