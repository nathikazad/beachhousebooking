import { needsStageReview } from "../../../utils/lib/crm/contracts";
import React, { ReactNode, useState } from "react";
import { FiChevronDown } from "react-icons/fi";
import moment from "moment-timezone";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { functionDateLabel } from "../../../utils/lib/crm/functionDate";
import { describeFunctions, type EventIndicators } from "../../../utils/lib/crm/timeline";
import { Header, MobileLayout, ReviewRow, Tabs, TextAction } from "../ui";
import { Stage, Visit, Portrait } from "./EventIndicators";
import { quoteLabel } from "../../../utils/lib/crm/pricing";
import s from "./events.module.css";

function dateRange({ first, last, count, primary }: ReturnType<typeof describeFunctions>) {
  if (!first || !last) return count > 1 ? count + " functions" : functionDateLabel(primary);
  const from = moment.utc(first);
  const to = moment.utc(last);
  if (first === last) return from.format("D MMM YYYY");
  if (from.isSame(to, "month")) return from.format("D") + "–" + to.format("D MMM YYYY");
  return from.format(from.isSame(to, "year") ? "D MMM" : "D MMM YYYY") + " – " + to.format("D MMM YYYY");
}

type Props = {
  event: Pick<EventRecord, "stage" | "functions" | "contacts" | "confirmed_count" | "held_count" | "manual_stage_unknown" | "booking_stage">;
  onOutcome?: React.MouseEventHandler<HTMLButtonElement>;
  outcomeDisabled?: boolean;
  owner: string;
  onEditQuote?: (button: HTMLButtonElement) => void;
  onOwner?: React.MouseEventHandler<HTMLButtonElement>;
  ownerDisabled?: boolean;
  revisionCheck?: ReactNode;
  indicators: EventIndicators;
  titleRef?: React.Ref<HTMLHeadingElement>;
  onBack: () => void;
  children: ReactNode;
  onReturnToDetails?: () => void;
  progress?: (active: boolean) => ReactNode;
};

export function EventDetailsScreen({
  event,
  onOutcome,
  outcomeDisabled,
  owner,
  onOwner,
  onEditQuote,
  ownerDisabled,
  revisionCheck,
  indicators,
  onBack,
  children,
  progress,
  onReturnToDetails,
  titleRef,
}: Props) {
  const [tab, setTab] = useState<"details" | "progress">("details");
  const summary = describeFunctions(event.functions);
  const amount = quoteLabel(indicators, "detail");
  const identity = (
    <>
      <Portrait name={owner} url={indicators.ownerPhotoUrl} />
      <span>{owner}</span>
    </>
  );
  const badge = needsStageReview(event) ? <span>Review stage</span> : <Stage value={event.stage} />;
  const details = (
    <>
      <div className={s.overview}>
        <h2>
          {summary.name} · {dateRange(summary)}
        </h2>
        <div>
          {onOutcome ? (
            <button type="button" className={s.outcome} aria-haspopup="dialog" disabled={outcomeDisabled} onClick={onOutcome}>
              {badge}
              <FiChevronDown aria-hidden />
            </button>
          ) : badge}
          {event.stage === "confirmed" && <span>{event.confirmed_count} of {event.functions.length} confirmed</span>}
          {event.stage === "pre_confirmed" && <span>{event.held_count} of {event.functions.length} dates held</span>}
          <Visit visit={indicators.visit} />
          {onOwner ? (
            <button
              className={s.rep}
              type="button"
              disabled={ownerDisabled}
              aria-haspopup="dialog"
              aria-label={"Change event owner, currently " + owner}
              onClick={onOwner}
            >
              {identity}
              <FiChevronDown aria-hidden />
            </button>
          ) : (
            <span className={s.rep}>{identity}</span>
          )}
        </div>
        <ReviewRow
          label="Event quote"
          value={indicators.estimatePaise !== null && onEditQuote ? (
            <TextAction aria-haspopup="dialog" onClick={(e) => onEditQuote(e.currentTarget)}>{amount}</TextAction>
          ) : amount}
        />
      </div>
      {children}
      {tab === "details" && revisionCheck}
    </>
  );
  return (
    <MobileLayout
      header={<Header titleRef={titleRef} title={event.contacts[0].person.full_name} onBack={onBack} />}
    >
      {progress ? (
        <Tabs
          label="Event"
          value={tab}
          onChange={(key) => {
            if (tab === "progress" && key === "details") onReturnToDetails?.();
            setTab(key);
          }}
          items={[
            { key: "details", label: "Event details", panel: details },
            { key: "progress", label: "Progress updates", panel: progress(tab === "progress") },
          ]}
        />
      ) : (
        details
      )}
    </MobileLayout>
  );
}
