import type { QueryExecutor } from "../helper";
import { readAvailability } from "./availability.server";
import { ended, type Availability, type BookingList, type Link } from "./bookingLinks";
import { BookingError, checkReview, sign, type Coverage, type EventState } from "./bookingCoverage.server";
import { isOpenStage } from "./contracts";
import {
  completeFunction,
  holdActions,
  holdPeriod,
  linkedSchedule,
  releasePeriods,
  type ScheduledFunction,
} from "./holdReview.server";
import type { HoldReview, ReservationCommand } from "./holds";

type Request = Extract<
  ReservationCommand,
  { action: "review_hold" | "review_release" | "hold" | "release_hold" }
>;

// Only removal of the last uncovered function can finish coverage. A live
// link to that function must be resolved separately, never by deleting it.
export function lastUncovered(event: EventState, { functions, links, covered }: Coverage) {
  if (!isOpenStage(event.stage) || functions.length < 2) return;
  const remaining = functions.filter((f) => !covered.includes(f.id));
  if (remaining.length !== 1) return;
  const id = remaining[0].id;
  if (links.some((link) => !ended(link) && link.current.includes(id))) return;
  return id;
}

// Reopening retires the invalid parts of existing mappings. Missing data
// without an affected mapping is not sufficient to change a closed event.
export function canReopen(event: EventState, { functions, covered, links }: Coverage) {
  return (
    event.stage === "converted" &&
    functions.some((f) => !covered.includes(f.id) && links.some((link) => link.current.includes(f.id)))
  );
}

function siblingsCovered(
  selected: string | undefined,
  items: ScheduledFunction[],
  active: Link[],
  availability: Availability | null,
) {
  return items.every((f) => {
    if (f.id === selected) return true;
    if (
      !f.venues.length ||
      !active.some((r) => r.booking?.inventory === "verified" && r.covered.includes(f.id))
    )
      return false;
    return f.venues.every((v) => {
      const status = availability?.[f.id]?.[v]?.kind;
      return status === "held_here" || status === "booked";
    });
  });
}

export async function listReservations(
  db: QueryExecutor,
  id: string,
  event: EventState,
  coverage: Coverage,
): Promise<BookingList> {
  const { links, covered, review, functions } = coverage;
  const active = links.filter((link) => !ended(link));
  const items = functions.map((f) => linkedSchedule(f, active));
  // Closed inquiries still need checks for their existing links and releases.
  const candidates = isOpenStage(event.stage)
    ? items
    : items.filter((item) => active.some((link) => link.current.includes(item.id)));
  const availability = await readAvailability(db, id, candidates, active);
  const target = lastUncovered(event, coverage);
  const removal = target
    ? {
        function_id: target,
        proof: siblingsCovered(target, items, active, availability)
          ? sign(["remove_and_convert", review, target])
          : null,
      }
    : undefined;
  return {
    removal,
    links,
    covered,
    canReopen: canReopen(event, coverage),
    fullyCovered:
      isOpenStage(event.stage) && items.length > 0 && siblingsCovered(undefined, items, active, availability),
    review,
    availability,
    actions: holdActions(event.stage, items, active, availability),
    linkedPeriods: Object.fromEntries(items.flatMap((f) => (f.linkedPeriod ? [[f.id, f.linkedPeriod]] : []))),
    bookingGuests: Object.fromEntries(
      items.flatMap((f) => (f.bookingGuests === undefined ? [] : [[f.id, f.bookingGuests]])),
    ),
  };
}

type Review = {
  details: HoldReview;
  item: ScheduledFunction;
  client: { name: string; phone: string };
  link?: Link;
};

export async function reviewReservation(
  db: QueryExecutor,
  command: Request,
  event: EventState,
  coverage: Coverage,
): Promise<Review> {
  const { functions, links, contacts, review } = coverage;
  const { event_id, function_id } = command;
  const selected = functions.find((f) => f.id === function_id);
  if (!selected) throw new BookingError("stale");
  const active = links.filter((link) => !ended(link));
  const link = active.find((row) => row.current.includes(function_id));
  const proof = (value: Omit<HoldReview, "proof">) => {
    const proof = sign(["reservation", review, function_id, value]);
    if ("proof" in command) checkReview(command.proof, proof);
    return { ...value, proof };
  };

  if ("fill" in command) {
    if (!isOpenStage(event.stage) || link) throw new BookingError("stale");
    const primary = contacts.find((contact) => contact.is_primary);
    if (!primary) throw new BookingError("customer");
    const item = completeFunction(selected, command.fill);
    const period = item && holdPeriod(item);
    if (!item || !period) throw new BookingError("invalid");
    const reviewed = functions.map((f) => (f.id === function_id ? item : linkedSchedule(f, active)));
    const availability = await readAvailability(db, event_id, reviewed, active);
    for (const venue of item.venues) {
      const status = availability?.[item.id]?.[venue]?.kind;
      if (status === "available") continue;
      if (!status || status === "review" || status === "unsupported") throw new BookingError("uncertain");
      throw new BookingError("conflict");
    }
    const converts = siblingsCovered(function_id, reviewed, active, availability);
    // A final hold also closes open work. Do not strand the inquiry with
    // every function mapped but no way to verify or consent to that effect.
    if (!converts && functions.every((f) => f.id === function_id || coverage.covered.includes(f.id)))
      throw new BookingError("uncertain");
    const client = { name: primary.name, phone: primary.phone };
    return {
      item,
      client,
      details: proof({
        action: "hold",
        periods: [period],
        customer: client.name,
        converts,
        reopens: false,
      }),
    };
  }

  if (!link?.booking || link.booking.status !== "preconfirmed") throw new BookingError("changed");
  const affected = functions.filter((f) => link.current.includes(f.id)).map((f) => linkedSchedule(f, active));
  const availability = await readAvailability(db, event_id, affected, active);
  if (!availability) throw new BookingError("uncertain");
  const periods = releasePeriods(link, affected, availability);
  if (!periods) throw new BookingError("scope");
  const reopens = event.stage === "converted";
  if (command.action === "release_hold" && reopens !== !!command.reopen) throw new BookingError("invalid");
  const client = { name: link.booking.name, phone: link.booking.phone };
  return {
    item: selected,
    link,
    client,
    details: proof({
      action: "release_hold",
      periods,
      customer: client.name,
      converts: false,
      reopens,
    }),
  };
}
