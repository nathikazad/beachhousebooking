import { printInIndianTime } from "../utils/lib/bookingType";
import type { BookingFormProps } from "./useBookingEditor";

export default function BookingVersionNavigation({ editor }: Pick<BookingFormProps, "editor">) {
  const { currentVersion, currentIndex, loading, viewingHistory, moveFormState } = editor;
  if (!currentVersion) return null;
  return (
    <div className="my-4 flex items-center justify-between gap-2">
      {currentIndex > 0 ? (
        <button
          type="button"
          className="text-selectedButton bg-transparent p-2"
          aria-label="Earlier booking version"
          onClick={() => moveFormState("previous")}
          disabled={loading}
        >
          <span className="material-symbols-outlined">arrow_back</span>
        </button>
      ) : <span />}
      <div className="small-text" aria-live="polite">
        <p>Created by <strong>{currentVersion.createdBy.name}</strong> on{" "}
          <strong>{printInIndianTime(currentVersion.createdDateTime)}</strong></p>
        <p>Updated by <strong>{currentVersion.updatedBy.name}</strong> on{" "}
          <strong>{printInIndianTime(currentVersion.updatedDateTime)}</strong></p>
      </div>
      {viewingHistory ? (
        <button
          type="button"
          className="text-selectedButton bg-transparent p-2"
          aria-label="Later booking version"
          onClick={() => moveFormState("next")}
          disabled={loading}
        >
          <span className="material-symbols-outlined">arrow_forward</span>
        </button>
      ) : <span />}
    </div>
  );
}
