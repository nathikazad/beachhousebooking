import { staffLabel } from "../../../utils/lib/crm/workspace";
import React, { ReactNode, RefObject, useLayoutEffect, useCallback } from "react";
import Link from "next/link";
import moment from "moment-timezone";
import { Stage, Visit, Portrait } from "./EventIndicators";
import { groupEvents, type TimelineEvent, type TimelineRow } from "../../../utils/lib/crm/timeline";
import { Button } from "../ui";
import { rememberPosition, takeTimelinePosition } from "./returnPosition";
import s from "./events.module.css";
import { formatInr } from "./RecordSections";

export function estimateLabel(paise: number | null) {
  return paise === null ? "No quote yet" : "Est. " + formatInr(paise);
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
  matches,
  remember,
}: {
  row: TimelineRow;
  matches?: string[];
  remember: (link: HTMLAnchorElement) => void;
}) {
  return (
    <Link
      className={s.event}
      href={"/crm/event?id=" + row.id + "&from=events"}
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
        {matches && matches.length > 0 && (
          <span className={s.summary}>Matched contact · {matches.join(", ")}</span>
        )}
        <Portrait name={staffLabel(row.owner.display_name)} url={row.ownerPhotoUrl} />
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
  matchedNames?: ReadonlyMap<string, string[]>;
  controls?: ReactNode;
  empty?: ReactNode;
};

export function EventsTimeline({ events, failed, retry, today, staffId, scroll, controls, empty, matchedNames }: Props) {
  const remember = useCallback(
    (link: HTMLAnchorElement, entry?: string) => {
      const screen = scroll.current;
      const month = link.closest<HTMLElement>("[data-month]")?.dataset.month;
      if (!screen || !month || !link.dataset.event) return;
      rememberPosition(
        {
          staffId,
          id: link.dataset.event,
          month,
          top: screen.scrollTop,
          offset: link.getBoundingClientRect().top - screen.getBoundingClientRect().top,
        },
        entry,
      );
    },
    [staffId, scroll],
  );

  // Browser Forward opens the detail without clicking its link. Capture a
  // fresh position before Next replaces the list, using the departing key.
  useLayoutEffect(() => {
    const entry = history.state?.key;
    function onPop() {
      const links = scroll.current?.querySelectorAll<HTMLAnchorElement>("a[data-event]");
      const link = Array.from(links ?? []).find((item) => item.href === location.href);
      if (link) remember(link, entry);
    }
    window.addEventListener("popstate", onPop, true);
    return () => window.removeEventListener("popstate", onPop, true);
  }, [remember, scroll, events]);

  // Store only an anchor and offset on this history entry. A different visit
  // to Events starts at the top. The list itself is always read afresh.
  useLayoutEffect(() => {
    const screen = scroll.current;
    if (!screen || !events || failed) return;
    const saved = takeTimelinePosition(staffId);
    if (!saved) return;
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
  }, [events, failed, scroll, staffId]);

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
      <span className="sr-only" role="status">
        {matchedNames && (events.length === 1 ? "1 matching event" : events.length + " matching events")}
      </span>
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
            <EventTimelineRow key={row.id} row={row} matches={matchedNames?.get(row.id)} remember={remember} />
          ))}
        </section>
      ))}
    </>
  );
}
