import { useRouter } from "next/router";
import BookingEditor from "@/components/BookingEditor";

const ViewBookingPage = () => {
  const router = useRouter();
  const id = Number(router.query.id);
  if (!router.isReady) return null;
  if (!Number.isSafeInteger(id) || id <= 0) return <p role="alert">Invalid booking number.</p>;
  return (
    <div className="h-full laptop-up:h-[calc(100%-96px)] flex items-start justify-center mt-4 w-full">
      <BookingEditor key={id} bookingId={id} />
    </div>
  );
};
ViewBookingPage.useNoLayout = true;
export default ViewBookingPage;
