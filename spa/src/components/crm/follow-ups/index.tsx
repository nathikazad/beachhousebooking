import React from "react";
import { useCrmSession } from "../session";
import { EventSteps, type StepsProps } from "./EventSteps";

export type { EditingState } from "./Editor";

export function EventReminders(props: StepsProps) {
  return <EventSteps key={props.event.id} {...props} session={useCrmSession()} />;
}
