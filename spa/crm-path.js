// Used before React mounts, in the Next document and in the app dispatcher.
const isCrmPage = path => path === "/crm" || path.startsWith("/crm/");
exports.isCrmPage = isCrmPage;

// Production serves each installed app from its own host, so Booking's
// manifest scope "/" cannot capture CRM links or the reverse. The routes in
// ../vercel.json use these names. Local dev and previews serve both apps from
// one origin.
const crmHost = "bluehouse-crm.vercel.app";
const bookingHost = "beachhousebooking-hr.vercel.app";
exports.crmHost = crmHost;
exports.bookingHost = bookingHost;

// The absolute address of `path` (with any query) in the app that owns it,
// seen from the page at `here`. It is another origin only in production,
// when `here` belongs to the other app.
const appUrl = (path, here) => {
  // Lowercase like Vercel's routes, so the two can never send a path back and forth.
  const owner = isCrmPage(path.replace(/[?#].*/, "").toLowerCase()) ? crmHost : bookingHost;
  const production = here.host === crmHost || here.host === bookingHost;
  return (production ? "https://" + owner : here.origin) + path;
};
exports.appUrl = appUrl;

// Where to send a page at `asPath` that the app at `here` must not show, or
// null. Next's in-app navigation, including Back over old history entries,
// never asks the server, so the host routes in vercel.json can't stop one
// installed app from rendering the other's page in its own window.
exports.otherAppUrl = (asPath, here) => {
  const url = appUrl(asPath, here);
  return new URL(url).origin === here.origin ? null : url;
};
