import Link from "next/link";
import { Header, MobileLayout } from "@/components/crm/ui";

export default function MissingPage() {
  return (
    <MobileLayout header={<Header title="Page unavailable" />}>
      <Link href="/crm" className="underline py-3">Return to Today</Link>
    </MobileLayout>
  );
}
