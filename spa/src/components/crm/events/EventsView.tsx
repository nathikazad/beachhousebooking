import React, { createContext, ReactNode, useContext, useState } from "react";

const Context = createContext<[string, (value: string) => void] | null>(null);

// Mounted inside the keyed staff tree only for Events and its details.
// Leaving these routes, reloading or changing staff discards the private query.
export function EventsView({ children }: { children: ReactNode }) {
  return <Context.Provider value={useState("")}>{children}</Context.Provider>;
}

export function useEventQuery() {
  const query = useContext(Context);
  if (!query) throw new Error("Search requires the Events view");
  return query;
}
