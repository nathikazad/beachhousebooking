import React from "react";
import {
  chooseSource,
  sourceChoice,
  sourceLabel,
  sources,
  type SourceDraft,
} from "../../../utils/lib/crm/inquirySource";
import { TextField } from "../ui";
import { Dropdown } from "../ui/Dropdown";

export function SourceField({
  value,
  onChange,
  triggerRef,
}: {
  value: SourceDraft;
  onChange: (next: SourceDraft) => void;
  triggerRef?: React.RefObject<HTMLButtonElement>;
}) {
  const choice = sourceChoice(value);
  // A historical Other can stay blank until staff start replacing its source.
  const needsDetail = !!value.customSource || !!value.referral_source;
  return (
    <>
      <Dropdown
        label="Inquiry source"
        placeholder="Choose a source"
        hint={!choice ? "Choose an inquiry source to continue." : undefined}
        required
        triggerRef={triggerRef}
        options={sources}
        value={choice}
        display={choice && choice !== "Other" ? sourceLabel(value) : undefined}
        onChange={(next) => onChange(chooseSource(next))}
      />
      {choice === "Other" && (
        <TextField
          label="Other source"
          hint={
            needsDetail && !value.referral_source?.trim()
              ? "Enter a source or choose another option."
              : undefined
          }
          required={needsDetail}
          pattern=".*\S.*"
          value={value.referral_source ?? ""}
          onChange={(e) =>
            onChange({ channel: "other", customSource: true, referral_source: e.target.value })
          }
        />
      )}
    </>
  );
}
