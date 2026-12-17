import type { QueryExecutor } from "../helper";
import { readAvailability } from "./availability.server";
import type { BookingList, Link } from "./bookingLinks";
import { BookingError, checkReview, sign, type Coverage, type EventState } from "./bookingCoverage.server";
import { isOpenStage } from "./contracts";
import {
  completeFunction,
  holdActions,
  holdPeriod,
  releasePeriods,
  type ScheduledFunction,
} from "./holdReview.server";
import type { HoldReview, ReservationCommand } from "./holds";

type Request = Extract<ReservationCommand, { function_id: string }>;

// A cancelled, removed or deliberately downgraded reservation can be
// replaced, but the old mapping remains evidence until a real write.
export function ended(link: Link) {
  return link.booking === null || link.booking.inventory === "ended";
}

export async function listReservations(
  db: QueryExecutor,
  id: string,
  event: EventState,
  coverage: Coverage,
): Promise<BookingList> {
  const { links, covered, review, functions } = coverage;
  const active = links.filter((link) => !ended(link));
  const availability = await readAvailability(db, id, functions, active);
  return {
    links,
    covered,
    review,
    availability,
    actions: holdActions(event.stage, functions, active, availability),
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
    const availability = await readAvailability(db, event_id, [item], active);
    for (const venue of item.venues) {
      const status = availability?.[item.id]?.[venue]?.kind;
      if (status === "available") continue;
      if (!status || status === "review" || status === "unsupported") throw new BookingError("uncertain");
      throw new BookingError("conflict");
    }
    const converts = functions.every(
      (f) =>
        f.id === function_id ||
        active.some((r) => r.booking?.inventory === "verified" && r.covered.includes(f.id)),
    );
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
  const affected = functions.filter((f) => link.current.includes(f.id));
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
