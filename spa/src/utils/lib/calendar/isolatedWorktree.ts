// Synthetic Booking reads and writes use local inventory only. Neither
// availability hints nor post-commit sync should contact external calendars.
export function isIsolatedBookingWorktree() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(url);
}
