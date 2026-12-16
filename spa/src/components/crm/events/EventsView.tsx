import React, { createContext, ReactNode, useContext, useState } from "react";
import { type EventFilters, noFilters } from "../../../utils/lib/crm/eventFilters";

type Owner = { owner_staff_id: string; owner: { display_name: string } };

type View = {
  query: string;
  setQuery: (value: string) => void;
  filters: EventFilters;
  selectedOwners: Owner[];
  setFilters: (value: EventFilters, events?: readonly Owner[]) => void;
};
const Context = createContext<View | null>(null);

// Mounted inside the keyed staff tree only for Events and its details.
// Leaving these routes, reloading or changing staff discards the private view.
export function EventsView({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState("");
  const [filters, apply] = useState(noFilters);
  const [selectedOwners, remember] = useState<Owner[]>([]);
  function setFilters(value: EventFilters, events: readonly Owner[] = []) {
    // A rep can lose their last matching event while the filter stays active.
    // Retain only selected names, never a copy of the event or its contacts.
    const names = new Map(selectedOwners.map((rep) => [rep.owner_staff_id, rep.owner]));
    for (const row of events) names.set(row.owner_staff_id, row.owner);
    remember(
      value.staff.flatMap((owner_staff_id) => {
        const owner = names.get(owner_staff_id);
        return owner ? [{ owner_staff_id, owner }] : [];
      }),
    );
    apply(value);
  }
  return (
    <Context.Provider value={{ query, setQuery, filters, setFilters, selectedOwners }}>
      {children}
    </Context.Provider>
  );
}

export function useEventsView() {
  const view = useContext(Context);
  if (!view) throw new Error("Events requires the Events view");
  return view;
}
