// Paid Featured listings (see /advertise). A listing is paid-Featured while its
// featured_until date is today or later. The older boolean `featured` column is
// separate: it marks a few hand-picked craft-beverage listings that sort first on
// the homepage's craft beverage filter, is not paid, and gets no badge.
//
// Plain, dependency-free ESM so it runs under `node --test`. Dates are
// "YYYY-MM-DD" strings, compared as text.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// True when the listing's paid Featured placement runs through `today` or later.
export function isPaidFeatured(listing, today) {
  const until = listing?.featured_until;
  if (typeof until !== "string" || !DATE_RE.test(until.slice(0, 10))) return false;
  if (typeof today !== "string" || !DATE_RE.test(today)) return false;
  return until.slice(0, 10) >= today;
}

// The ids of the listings that are paid-Featured on `today`.
export function paidFeaturedIds(listings, today) {
  return (Array.isArray(listings) ? listings : [])
    .filter((l) => isPaidFeatured(l, today))
    .map((l) => l.id);
}

// A copy of `listings` with the ids in `featuredIds` moved to the top, keeping
// the existing order within each group (Array.prototype.sort is stable).
export function featuredFirst(listings, featuredIds) {
  const ids = featuredIds instanceof Set ? featuredIds : new Set(featuredIds || []);
  if (ids.size === 0) return [...listings];
  const rank = (l) => (ids.has(l.id) ? 0 : 1);
  return [...listings].sort((a, b) => rank(a) - rank(b));
}
