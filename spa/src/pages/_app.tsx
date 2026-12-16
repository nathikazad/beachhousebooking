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

const CrmApp = dynamic(() => import("@/components/crm/session"));

export default function MyApp(props: AppProps) {
  const path = props.router.pathname;
  if (path === "/crm" || path.startsWith("/crm/")) {
    return (
      <>
        <Head>
          <title>Blue House CRM</title>
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        </Head>
        <CrmApp>
          <props.Component {...props.pageProps} />
        </CrmApp>
      </>
    );
  }

  // Loading this module initializes Booking Auth and its storage listeners.
  const BookingApp = require("../layouts/BookingApp").default;
  return <BookingApp {...props} />;
}
