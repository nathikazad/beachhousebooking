import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { FiCamera, FiEdit3 } from "react-icons/fi";
import "../../src/styles/globals.css";
import {
  CrmRoot,
  MobileLayout,
  Header,
  BottomNav,
  BottomSheet,
  ChoiceCard,
  Button,
  FormHint,
  Destination,
} from "../../src/components/crm/ui";
import { Intake, SavedEvent } from "./examples";

const samples = [
  "Intake",
  "Empty",
  "Invalid",
  "Saved event",
  "Long record",
  "Save failure",
  "Navigation",
] as const;
type Sample = (typeof samples)[number];
function Examples() {
  const [example, show] = useState<Sample>();
  const [active, setActive] = useState<Destination>("today");
  const [open, setOpen] = useState(false);
  const back = () => show(undefined);
  if (!example)
    return (
      <MobileLayout header={<Header title="CRM · Local examples" />}>
        <FormHint>Synthetic records only. Changes reset on reload.</FormHint>
        {samples.map((name) => (
          <Button key={name} tone="secondary" onClick={() => show(name)}>
            {name}
          </Button>
        ))}
      </MobileLayout>
    );
  if (example === "Navigation")
    return (
      <MobileLayout
        header={<Header title={active === "today" ? "Today" : "Events"} />}
        bottom={
          <BottomNav
            active={active}
            onNavigate={setActive}
            onAdd={() => setOpen(true)}
          />
        }
      >
        <FormHint>
          {active === "today" ? "No follow-ups due today." : "No events yet."}
        </FormHint>
        <Button tone="secondary" onClick={back}>
          All examples
        </Button>
        <BottomSheet
          open={open}
          title="New event"
          onDismiss={() => setOpen(false)}
        >
          <ChoiceCard
            title="Scan a paper form"
            description="Unavailable in this example"
            disabled
            icon={<FiCamera aria-hidden />}
            onClick={() => {}}
          />
          <ChoiceCard
            title="Enter details"
            description="Call, WhatsApp or a walk-in."
            icon={<FiEdit3 aria-hidden />}
            onClick={() => {
              setOpen(false);
              show("Empty");
            }}
          />
        </BottomSheet>
      </MobileLayout>
    );
  if (
    example === "Saved event" ||
    example === "Long record" ||
    example === "Save failure"
  )
    return (
      <SavedEvent
        back={back}
        long={example === "Long record"}
        failOnce={example === "Save failure"}
      />
    );
  return <Intake back={back} initial={example} />;
}
createRoot(document.getElementById("root")!).render(
  <CrmRoot>
    <Examples />
  </CrmRoot>,
);
