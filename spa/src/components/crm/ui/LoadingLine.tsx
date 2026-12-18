import React from "react";
import { Skelly } from "use-skelly/react";

// One short line for a status that resolves to a single line, so nothing jumps
// when it finishes. The generic preset reserves 85px with a heading block.
const LINE = [{ x: 0, y: 3, w: "60%", h: 14, type: "text" as const }];

export function LoadingLine() {
  return <Skelly spec={LINE} />;
}
