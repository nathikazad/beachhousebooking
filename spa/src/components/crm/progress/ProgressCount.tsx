import React from "react";
import { PROGRESS_LIMIT, progressExcess } from "../../../utils/lib/crm/contracts";
import s from "./progress.module.css";

const limitLabel = PROGRESS_LIMIT.toLocaleString("en-IN");

type Props = {
  id: string;
  value: string;
  action: "continue" | "post";
  corrected: boolean;
  saved?: boolean;
};

// Native maxLength silently cuts a paste. Keep the full value and announce
// changes in validity without reading out the count on every keystroke.
export function ProgressCount({ id, value, action, corrected, saved }: Props) {
  const excess = progressExcess(value);
  return (
    <>
      <span role="status" className="sr-only">
        {excess > 0 && `Over the ${limitLabel}-character limit. Shorten your update to ${action}.`}
        {corrected && "Your update is within the character limit."}
        {saved && "Update saved"}
      </span>
      <p id={id} className={s.count} data-invalid={excess > 0}>
        {value.length.toLocaleString("en-IN")} of {limitLabel} characters
        {excess > 0 && ` · Remove ${excess.toLocaleString("en-IN")}`}
      </p>
    </>
  );
}
