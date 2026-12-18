import { useEffect } from "react";
import Link from "next/link";
import BookingForm from "./BookingForm";
import DesktopBookingForm from "./desktop/BookingForm.desktop";
import BaseModalComponent from "./ui/BaseModal";
import { Page, useBookingEditor } from "./useBookingEditor";
import { Skelly } from "use-skelly/react";

export default function BookingEditor({ bookingId }: { bookingId?: number }) {
  const editor = useBookingEditor(bookingId);
  const stale = editor.error?.code === "BOOKING_STALE";
  useEffect(() => {
    if (editor.formState.pageToShow === Page.EventPage) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [editor.formState.pageToShow]);
  if (editor.navigationFailed) {
    const { action, id } = editor.navigationFailed;
    const deleted = action === "delete";
    return (
      <div role="alert" className="p-6 text-center">
        <p>Booking {deleted ? "deleted" : "saved"}. We couldn’t open the next page.</p>
        <a className="btn mt-4" href={deleted ? "/protected/booking/list" : `/protected/booking/${id}`}>
          {deleted ? "Open bookings" : "Open booking"}
        </a>
      </div>
    );
  }
  if (editor.missing) {
    return (
      <div role="alert" className="p-6 text-center">
        <p>This booking is no longer available.</p>
        <Link className="btn mt-4" href="/protected/booking/list">Open bookings</Link>
      </div>
    );
  }
  if (editor.loadFailed) {
    return (
      <div role="alert" className="p-6 text-center">
        <p>Couldn’t load the complete booking. Check your connection and try again.</p>
        <button type="button" className="btn mt-4" onClick={() => window.location.reload()}>Reload booking</button>
      </div>
    );
  }
  if (!editor.ready) return <Skelly preset="generic" rows={8} className="p-6" />;
  return (
    <div className="w-full">
      <BaseModalComponent
        openModal={!!editor.error}
        message={editor.error?.message}
        onClose={editor.clearError}
        okText={stale ? "Keep draft" : undefined}
        noText={stale ? "Reload and discard draft" : undefined}
        onNo={stale ? () => window.location.reload() : undefined}
      />
      <BookingForm editor={editor} className="laptop-up:hidden" />
      <DesktopBookingForm editor={editor} className="tablet-down:hidden" />
    </div>
  );
}
