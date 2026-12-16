import React, { ReactNode, RefObject, useLayoutEffect, useState } from "react";
import Link from "next/link";
import moment from "moment-timezone";
import { FiClock, FiMapPin } from "react-icons/fi";
import {
  groupEvents,
  type EventIndicators,
  type TimelineEvent,
  type TimelineRow,
} from "../../../utils/lib/crm/timeline";
import { Avatar, Button } from "../ui";
import { rememberPosition, timelinePosition } from "./returnPosition";
import s from "./events.module.css";

export function estimateLabel(paise: number | null) {
  if (paise === null) return "No quote yet";
  const fraction = paise % 100;
  return (
    "Est. ₹" +
    Math.floor(paise / 100).toLocaleString("en-IN") +
    (fraction ? "." + String(fraction).padStart(2, "0") : "")
  );
}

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

function DateColumn({ first, last }: Pick<TimelineRow, "first" | "last">) {
  if (!first || !last) return <span className={s.date}>—</span>;
  const from = moment.utc(first);
  const to = moment.utc(last);
  const multiple = first !== last;
  const changedMonth = !from.isSame(to, "month");
  return (
    <span className={s.date}>
      <strong data-single={!multiple || changedMonth ? "" : undefined}>
        {from.format("DD")}
        {multiple && !changedMonth && "–" + to.format("DD")}
      </strong>
      {changedMonth
        ? "– " + to.format(from.isSame(to, "year") ? "D MMM" : "D MMM YYYY")
        : from.format("ddd") + (multiple ? "–" + to.format("ddd") : "")}
    </span>
  );
}

function EventTimelineRow({
  row,
  remember,
}: {
  row: TimelineRow;
  remember: (link: HTMLAnchorElement) => void;
}) {
  return (
    <Link
      className={s.event}
      href={"/crm/event?id=" + row.id}
      prefetch={false}
      data-event={row.id}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) remember(e.currentTarget);
      }}
    >
      <DateColumn {...row} />
      <span className={s.info}>
        <span className={s.customer}>{row.contacts[0].person.full_name}</span>
        <span className={s.summary}>
          {row.name}
          {row.count > 1 && " · " + row.count + " functions"}
          {row.partial && " · Dates pending"}
        </span>
        <Portrait name={row.owner.display_name} url={row.ownerPhotoUrl} />
        <span className={s.status}>
          <Stage value={row.stage} />
          <Visit visit={row.visit} />
          <span className={row.estimatePaise === null ? s.unknown : s.amount}>
            {estimateLabel(row.estimatePaise)}
          </span>
        </span>
      </span>
    </Link>
  );
}

type Props = {
  events: TimelineEvent[] | undefined;
  failed: boolean;
  retry: () => void;
  today: string;
  staffId: string;
  scroll: RefObject<HTMLDivElement>;
  controls?: ReactNode;
  empty?: ReactNode;
};

export function EventsTimeline({ events, failed, retry, today, staffId, scroll, controls, empty }: Props) {
  // Store only an anchor and offset on this history entry. A different visit
  // to Events starts at the top. The list itself is always read afresh.
  useLayoutEffect(() => {
    const screen = scroll.current;
    const saved = timelinePosition(staffId);
    if (!screen || !events || !saved) return;
    const section = Array.from(screen.querySelectorAll<HTMLElement>("[data-month]")).find(
      (el) => el.dataset.month === saved.month,
    );
    const row = Array.from(section?.querySelectorAll<HTMLElement>("[data-event]") ?? []).find(
      (el) => el.dataset.event === saved.id,
    );
    const anchor = row ?? section;
    screen.scrollTop = anchor
      ? screen.scrollTop +
        anchor.getBoundingClientRect().top -
        screen.getBoundingClientRect().top -
        (row ? saved.offset : 0)
      : saved.top;
    row?.focus({ preventScroll: true });
  }, [events, scroll, staffId]);

  if (failed)
    return (
      <>
        <p role="alert">Couldn’t load events. Check your connection.</p>
        <Button onClick={retry}>Try again</Button>
      </>
    );
  if (!events) return <p role="status">Loading events…</p>;
  return (
    <>
      {controls}
      {!events.length &&
        (empty ?? (
          <div className={s.empty}>
            <h2>No events yet</h2>
            <p>Tap + to add your first inquiry.</p>
          </div>
        ))}
      {groupEvents(events, today).map((group) => (
        <section data-month={group.key} key={group.key}>
          <div className={s.month}>
            <h2>
              {group.past && "Past · "}
              {group.month ? moment.utc(group.month, "YYYY-MM").format("MMMM YYYY") : "Date pending"}
            </h2>
            <span>
              {group.rows.length} {group.rows.length === 1 ? "event" : "events"}
            </span>
          </div>
          {group.rows.map((row) => (
            <EventTimelineRow
              key={row.id}
              row={row}
              remember={(link) => {
                const screen = scroll.current;
                if (!screen) return;
                rememberPosition({
                  staffId,
                  id: row.id,
                  month: group.key,
                  top: screen.scrollTop,
                  offset: link.getBoundingClientRect().top - screen.getBoundingClientRect().top,
                });
              }}
            />
          ))}
        </section>
      ))}
    </>
  );
}
