import BookingEditor from "@/components/BookingEditor";

const CreateBookingPage = () => {
  return (
    <div className="h-full laptop-up:h-[calc(100%-96px)] flex items-start justify-center my-4 w-full">
      <BookingEditor />
    </div>
  );
};
CreateBookingPage.useNoLayout = true;
export default CreateBookingPage;
