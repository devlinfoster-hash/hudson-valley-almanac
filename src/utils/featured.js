// Paid Featured listings (/advertise). A listing is a paid Featured listing
// while its featured_until date ("YYYY-MM-DD") is today or later. Those get the
// Featured badge and go first on their county and category pages; nothing else
// about the listing changes.
//
// This is separate from the older boolean `featured` column, which marks a few
// unpaid listings that sort first in the homepage's Craft Beverages view and
// carries no badge.

// Today's date in New York, "YYYY-MM-DD". `at` is a Date or an ISO string.
export function newYorkDate(at = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(at));
}

export function isPaidFeatured(listing, today) {
  const until = listing?.featured_until;
  return typeof until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(until) && until >= today;
}

// Paid Featured listings first, then the rest; each group keeps `compare`'s order.
export function featuredFirst(listings, today, compare) {
  const paid = [];
  const rest = [];
  for (const l of listings) (isPaidFeatured(l, today) ? paid : rest).push(l);
  return [...paid.sort(compare), ...rest.sort(compare)];
}
