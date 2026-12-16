import React, { createContext, ReactNode, useContext, useState } from "react";
import { type EventFilters, noFilters } from "../../../utils/lib/crm/eventFilters";

type View = {
  query: string;
  setQuery: (value: string) => void;
  filters: EventFilters;
  setFilters: (value: EventFilters) => void;
};
const Context = createContext<View | null>(null);

// Mounted inside the keyed staff tree only for Events and its details.
// Leaving these routes, reloading or changing staff discards the private view.
export function EventsView({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(noFilters);
  return <Context.Provider value={{ query, setQuery, filters, setFilters }}>{children}</Context.Provider>;
}

export function useEventsView() {
  const view = useContext(Context);
  if (!view) throw new Error("Events requires the Events view");
  return view;
}
