import { CrmInputError, parseFunction, type FunctionInput } from "./contracts";
import {
  compareFunctionDates,
  functionDateLabel,
  monthLabel,
  type FunctionDate,
} from "./functionDate";
import type { EventRecord } from "./reads";
import { functionChoices, type FunctionChoices } from "./functionChoices";

export type FunctionDraft = {
  key: string;
  name: string;
  guest_count: string;
  event_date: string;
  // Undefined on the untouched first field so its calendar opens unselected.
  event_month?: string | null;
  start_time: string;
  end_time: string;
  notes: string;
  choices: FunctionChoices;
};

export function functionDraft(row?: EventRecord["functions"][number]): FunctionDraft {
  return {
    choices: functionChoices(row?.choices),
    key: row?.id ?? crypto.randomUUID(),
    name: row?.name ?? "",
    guest_count: row?.guest_count?.toString() ?? "",
    event_date: row?.event_date ?? "",
    event_month: row ? row.event_month ?? null : undefined,
    start_time: row?.start_time?.slice(0, 5) ?? "",
    end_time: row?.end_time?.slice(0, 5) ?? "",
    notes: row?.notes ?? "",
  };
}

// Only an explicit Add starts with the preceding answer. An imported or
// existing function is always read on its own, even if its date is blank.
export function nextFunction(previous?: FunctionDraft): FunctionDraft {
  const draft = functionDraft();
  if (!previous) return draft;
  return { ...draft, event_date: previous.event_date, event_month: previous.event_month ?? null };
}

export function withFunctionDate(draft: FunctionDraft, choice: FunctionDate): FunctionDraft {
  if (choice.kind === "exact") return { ...draft, event_date: choice.day, event_month: null };
  // Confirming the existing answer must not erase a hidden time on a legacy row.
  if (choice.kind === "undecided" && !draft.event_date && draft.event_month === null) return draft;
  return {
    ...draft,
    event_date: "",
    event_month: choice.kind === "month" ? choice.month : null,
    start_time: "",
    end_time: "",
  };
}

export function functionInput(draft: FunctionDraft): FunctionInput {
  const { name, event_date, start_time, end_time, notes } = draft;
  const guests = draft.guest_count.trim();
  if (guests && !/^\d+$/.test(guests)) throw new CrmInputError("guest_count");
  return parseFunction({
    name,
    event_date,
    event_month: draft.event_month ?? null,
    start_time,
    end_time,
    notes,
    choices: draft.choices,
    guest_count: guests ? Number(guests) : null,
  });
}

type Schedule = Pick<FunctionInput, "name" | "event_date" | "event_month" | "start_time">;

// Input order is insertion order (position on reads). Never renumber storage
// when editing a date or confuse a card number with a persistent identity.
export function orderFunctions<T extends Schedule>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const order = compareFunctionDates(a, b);
    if (order || !a.event_date) return order;
    return (a.start_time?.slice(0, 5) || "99").localeCompare(b.start_time?.slice(0, 5) || "99");
  });
}

export function functionSummary(items: readonly Schedule[]) {
  const sorted = orderFunctions(items);
  const dated = sorted.every((item) => item.event_date) ? sorted : [];
  return {
    count: items.length,
    names: sorted.map((item) => item.name),
    firstDate: dated[0]?.event_date ?? null,
    lastDate: dated[dated.length - 1]?.event_date ?? null,
  };
}

export function functionPeriod(items: readonly Schedule[]) {
  // A mixed list has no safe overall range. Each row carries its own answer.
  const month = items[0]?.event_month;
  if (month && items.every((item) => item.event_month === month)) return monthLabel(month);
  const { firstDate, lastDate } = functionSummary(items);
  if (!firstDate || !lastDate) return null;
  const first = firstDate.slice(0, 7);
  const last = lastDate.slice(0, 7);
  return first === last ? monthLabel(first) : monthLabel(first) + " – " + monthLabel(last);
}

function clock(value: string, showMinutes = false) {
  const hours = Number(value.slice(0, 2));
  const minutes = value.slice(3, 5);
  if (!showMinutes && hours === 12 && minutes === "00") return "noon";
  return (
    (hours % 12 || 12) +
    (!showMinutes && minutes === "00" ? "" : ":" + minutes) +
    (hours < 12 ? " am" : " pm")
  );
}

export function scheduleParts(item: FunctionDraft, format: "compact" | "card" = "compact") {
  const { start_time, end_time } = item;
  const date = functionDateLabel(item, format === "card" ? "ddd, D MMM YYYY" : "ddd D MMM YYYY");
  const time =
    start_time && end_time
      ? clock(start_time, format === "card") + " – " + clock(end_time, format === "card")
      : start_time
        ? "From " + clock(start_time)
        : end_time
          ? "Until " + clock(end_time)
          : "";
  return { date, time: time ? time + " IST" : "" };
}

export function scheduleLabel(item: FunctionDraft) {
  const { date, time } = scheduleParts(item);
  return [date, time].filter(Boolean).join(" · ");
}
