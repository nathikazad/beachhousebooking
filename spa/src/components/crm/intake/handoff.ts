import React, { createContext } from "react";

// Scoped to the verified staff tree. Never persist a prompt in router history.
export const SaveHandoff = createContext<React.MutableRefObject<
  { id: string; prompt: boolean } | undefined
> | null>(null);
