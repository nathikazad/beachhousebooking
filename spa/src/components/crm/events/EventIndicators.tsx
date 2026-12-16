import React, { useState } from "react";
import { FiClock, FiMapPin } from "react-icons/fi";
import type { EventIndicators } from "../../../utils/lib/crm/timeline";
import { Avatar } from "../ui";
import s from "./events.module.css";

export function Stage({ value }: { value: string }) {
  const names: Record<string, string> = {
    new_inquiry: "New",
    quote_sent: "Quote sent",
    lost: "Lost",
    converted: "Converted",
  };
  return (
    <span className={s.stage} data-stage={value}>
      {names[value] ?? value}
    </span>
  );
}

export function Visit({ visit }: Pick<EventIndicators, "visit">) {
  if (!visit) return null;
  return (
    <>
      {visit.completed > 0 && (
        <span className={s.visited}>
          <FiMapPin aria-hidden />
          {visit.completed} {visit.completed === 1 ? "visit" : "visits"}
        </span>
      )}
      {visit.scheduled && (
        <span className={s.scheduled}>
          <FiClock aria-hidden />
          Scheduled
        </span>
      )}
      {!visit.scheduled && !visit.completed && <span>No visits</span>}
    </>
  );
}

export function Portrait({ name, url }: { name: string; url: string | null }) {
  const [failed, setFailed] = useState<string>();
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  return (
    <span role="img" aria-label={"Assigned to " + name} className={s.portrait} title={name}>
      {url && url !== failed ? (
        // Staff portraits can be short-lived private URLs. Keep them out of the image optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" src={url} referrerPolicy="no-referrer" onError={() => setFailed(url)} />
      ) : (
        <Avatar initials={initials} />
      )}
    </span>
  );
}
