// Used before React mounts, in the Next document and in the app dispatcher.
exports.isCrmPage = path => path === "/crm" || path.startsWith("/crm/");

// Production serves each installed app from its own host, so Booking's
// manifest scope "/" cannot capture CRM links or the reverse. The routes in
// ../vercel.json use these names. Local dev and previews serve both apps from
// one origin.
const crmHost = "bluehouse-crm.vercel.app";
const bookingHost = "beachhousebooking-hr.vercel.app";
exports.crmHost = crmHost;
exports.bookingHost = bookingHost;

// An absolute Booking address for a link from a CRM page at `here`.
exports.bookingUrl = (path, here) =>
  (here.host === crmHost ? "https://" + bookingHost : here.origin) + path;
