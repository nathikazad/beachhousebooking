import BookingForm from "./BookingForm";
import DesktopBookingForm from "./desktop/BookingForm.desktop";
import BaseModalComponent from "./ui/BaseModal";
import { useBookingEditor } from "./useBookingEditor";

export default function BookingEditor({ bookingId }: { bookingId?: number }) {
  const editor = useBookingEditor(bookingId);
  const stale = editor.error?.code === "BOOKING_STALE";
  if (editor.loadFailed) {
    return (
      <div role="alert" className="p-6 text-center">
        <p>Couldn’t load the complete booking. Check your connection and try again.</p>
        <button type="button" className="btn mt-4" onClick={() => window.location.reload()}>Reload booking</button>
      </div>
    );
  }
  if (!editor.ready) return <p role="status" className="p-6">Loading booking…</p>;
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
