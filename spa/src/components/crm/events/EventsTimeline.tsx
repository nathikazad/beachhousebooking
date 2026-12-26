import { needsStageReview } from "../../../utils/lib/crm/stages";
import { staffLabel } from "../../../utils/lib/crm/workspace";
import React, { ReactNode, RefObject, useLayoutEffect, useCallback } from "react";
import Link from "next/link";
import moment from "moment-timezone";
import { Stage, Visit, Portrait } from "./EventIndicators";
import { monthLabel } from "../../../utils/lib/crm/functionDate";
import { groupEvents, type TimelineEvent, type TimelineRow } from "../../../utils/lib/crm/timeline";
import { Button } from "../ui";
import { rememberPosition, takeTimelinePosition, timelineEntry } from "./returnPosition";
import s from "./events.module.css";
import { Skelly } from "use-skelly/react";

function DateColumn({ first, last, month }: Pick<TimelineRow, "first" | "last" | "month">) {
  if (!first && month) return (
    <span className={s.date}>
      <strong>{moment.monthsShort(Number(month.slice(5)) - 1)}</strong>
      {month.slice(0, 4)}
    </span>
  );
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
          {row.lossReason && " · " + row.lossReason}
          {row.month && !row.first && " · Day undecided"}
        </span>
        {matches && matches.length > 0 && (
          <span className={s.summary}>Matched contact · {matches.join(", ")}</span>
        )}
        <Portrait name={staffLabel(row.owner.display_name)} url={row.ownerPhotoUrl} />
        <span className={s.status}>
          {needsStageReview(row) ? "Review stage" : <Stage value={row.stage} />}
          {row.booking_review && <span>Check Booking</span>}
          <Visit visit={row.visit} />
          <span className={!row.quoteCount ? s.unknown : s.amount}>
            {row.quoteCount
              ? row.quoteCount === 1 ? "1 quote" : row.quoteCount + " quotes"
              : row.quoteNeedsReview ? "Check quote history" : "No quotes yet"}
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
  empty: ReactNode;
};

export function EventsTimeline({ events, failed, retry, today, staffId, scroll, empty, matchedNames }: Props) {
  const remember = useCallback(
    (link: HTMLAnchorElement, entry = timelineEntry(), destination?: string) => {
      const screen = scroll.current;
      const month = link.closest<HTMLElement>("[data-month]")?.dataset.month;
      if (!screen || !month || !link.dataset.event) return;
      const links = Array.from(screen.querySelectorAll<HTMLAnchorElement>("a[data-event]"));
      const index = links.indexOf(link);
      rememberPosition(
        {
          staffId,
          id: destination ?? link.dataset.event,
          anchor: link.dataset.event,
          month,
          next: links[index + 1]?.dataset.event,
          previous: links[index - 1]?.dataset.event,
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
    const entry = timelineEntry();
    function onPop() {
      const screen = scroll.current;
      const query = new URLSearchParams(location.search);
      const id = query.get("id");
      if (!screen || location.pathname !== "/crm/event" || query.get("from") !== "events" || !id) return;
      const links = Array.from(screen.querySelectorAll<HTMLAnchorElement>("a[data-event]"));
      const bounds = screen.getBoundingClientRect();
      const visible = (item: HTMLAnchorElement) => {
        const box = item.getBoundingClientRect();
        return box.top >= bounds.top && box.bottom <= bounds.bottom;
      };
      const link =
        links.find((item) => item.dataset.event === id) ??
        links.find((item) => item === document.activeElement && visible(item)) ??
        links.find(visible);
      if (link) remember(link, entry, id);
      else rememberPosition({ staffId, id, month: "", top: screen.scrollTop, offset: 0 }, entry);
    }
    window.addEventListener("popstate", onPop, true);
    return () => window.removeEventListener("popstate", onPop, true);
  }, [remember, scroll, events, staffId]);

  // Store only an anchor and offset on this history entry. A different visit
  // to Events starts at the top. The list itself is always read afresh.
  useLayoutEffect(() => {
    const screen = scroll.current;
    if (!screen || !events || failed) return;
    const saved = takeTimelinePosition(staffId);
    if (!saved) return;
    // An owner change can remove this event from the filtered results.
    // Keep the following event in its place, even across a month boundary.
    const links = Array.from(screen.querySelectorAll<HTMLElement>("a[data-event]"));
    const find = (id?: string) => links.find((el) => el.dataset.event === id);
    const row = find(saved.anchor ?? saved.id) || find(saved.next) || find(saved.previous);
    screen.scrollTop = row
      ? screen.scrollTop + row.getBoundingClientRect().top - screen.getBoundingClientRect().top - saved.offset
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
  // The list grows without bound, so a preset stands in rather than a learned layout.
  if (!events) return <Skelly preset="feed" />;
  return (
    <>
      {!events.length && empty}
      {groupEvents(events, today).map((group) => (
        <section data-month={group.key} key={group.key}>
          <div className={s.month}>
            <h2>
              {group.past && "Past · "}
              {group.month ? monthLabel(group.month) : "Date not decided"}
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
