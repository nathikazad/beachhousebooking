import { EventsView } from "../components/crm/events/EventsView";
import { isCrmPage, otherAppUrl } from "../../crm-path";
// Before globals.css, so the app can retune the skeleton colours there.
import "use-skelly/style.css";
import "@/styles/globals.css";
import "@/styles/globalIcon.css";
const defaultUrl = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000";

export const metadata = {
  metadataBase: new URL(defaultUrl),
  title: "Next.js and Supabase Starter Kit",
  description: "The fastest way to build apps with Next.js and Supabase",
};

import type { AppProps } from "next/app";
import Head from "next/head";
import dynamic from "next/dynamic";
import { useEffect } from "react";

const CrmApp = dynamic(() => import("@/components/crm/session"));

const crmTitles: Record<string, string> = {
  "/crm": "Today",
  "/crm/events": "Events",
  "/crm/event": "Event details",
};

export default function MyApp(props: AppProps) {
  // Leave for the other app's address rather than show its page in this window.
  const leaveFor = typeof window === "undefined" ? null : otherAppUrl(props.router.asPath, location);
  useEffect(() => {
    if (leaveFor) location.replace(leaveFor);
  }, [leaveFor]);
  if (leaveFor) return null;

  const path = props.router.pathname;
  if (isCrmPage(path)) {
    const title = crmTitles[path];
    const page = <props.Component {...props.pageProps} />;
    return (
      <>
        <Head>
          <title>{title ? title + " · Blue House CRM" : "Blue House CRM"}</title>
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        </Head>
        <CrmApp>
          {path === "/crm/events" || path === "/crm/event" ? <EventsView>{page}</EventsView> : page}
        </CrmApp>
      </>
    );
  }

  // Loading this module initializes Booking Auth and its storage listeners.
  const BookingApp = require("../layouts/BookingApp").default;
  return <BookingApp {...props} />;
}
