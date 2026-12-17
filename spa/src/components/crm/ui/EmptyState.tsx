import React from "react";
import { Button } from "./feedback";
import type { Destination } from "./layout";
import s from "./emptyState.module.css";

export function EmptyState({
  tab,
  onAction,
  actionRef,
}: {
  tab: Destination;
  onAction: () => void;
  actionRef?: React.Ref<HTMLButtonElement>;
}) {
  const today = tab === "today";
  return (
    <div className={s.empty} data-tab={tab}>
      <svg
        aria-hidden="true"
        width="180"
        height="132"
        viewBox="0 0 180 132"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="90" cy="66" r="55" fill="#F3F4FF" />
        <path d="M22 89H158" stroke="#A5ACE9" strokeWidth="1.5" />
        <path d="M31 96H63M118 96H148M43 103H52M129 103H137" stroke="#CAD0F6" strokeWidth="2" />
        <path d="M31 49h25M124 36h23" stroke="#D4D9FA" strokeWidth="3" />
        {today ? (
          <g>
            <circle cx="90" cy="74" r="31" fill="#FFDDA2" />
            <path d="M90 28v7M59 40l5 6M47 64l-7-2M121 40l-5 6M133 64l7-2" stroke="#F6BA62" strokeWidth="3" />
            <path d="M33 81Q56 69 86 83T148 81V90H33Z" fill="#ADB6FA" />
            <path d="M26 89Q51 102 90 84T154 89Q101 114 26 89Z" fill="#6872DD" />
            <path d="M72 104h36M82 111h16" stroke="#9AA5EF" strokeWidth="2.5" />
            <path d="M79 62l8 8 15-16" stroke="#715020" strokeWidth="4" />
          </g>
        ) : (
          <g>
            <circle cx="114" cy="45" r="16" fill="#FFDDA2" />
            <path d="M39 89Q40 61 60 79Q73 54 90 89M110 89Q128 53 137 74Q153 74 153 89" fill="#A8B4F6" />
            <path d="M60 89V53L87 33L114 53V89Z" fill="#FFFFFF" stroke="#6973D7" strokeWidth="2" />
            <path d="M54 56L87 30L120 56" stroke="#535CCE" strokeWidth="5" />
            <path d="M76 89V70a11 11 0 0 1 22 0V89" fill="#818BE6" />
            <circle cx="87" cy="49" r="4" fill="#B9C2FA" />
            <path
              d="M46 88Q49 66 42 50M42 50Q32 38 23 53Q34 47 42 50Q28 53 32 66Q35 55 42 50Q46 35 59 41Q48 43 42 50Q54 46 57 60Q50 52 42 50"
              stroke="#5963C1"
              strokeWidth="2.4"
              fill="#828CDC"
            />
            <path d="M68 96h38M61 103h50" stroke="#BBC3F6" strokeWidth="2.5" />
            <circle cx="126" cy="88" r="17" fill="#555DD4" stroke="white" strokeWidth="3" />
            <path d="M120 88h12M126 82v12" stroke="white" strokeWidth="2.4" />
          </g>
        )}
      </svg>
      <div role="status">
        <h2>{today ? "You’re all caught up" : "No events yet"}</h2>
        <p>
          {today
            ? "You have no follow-ups or site visits due today."
            : "Scan a paper form or enter the details to add your first event."}
        </p>
      </div>
      <Button
        ref={actionRef}
        tone={today ? "secondary" : "primary"}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          onAction();
        }}
      >
        {today ? "View events" : "Add event"}
      </Button>
    </div>
  );
}
