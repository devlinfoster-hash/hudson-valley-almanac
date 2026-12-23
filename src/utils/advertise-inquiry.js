// /advertise "Get started" form: field cleanup, the same spam checks as Submit
// a Listing, and the insert into public.advertise_inquiries (insert-only for
// the public). Plain ESM so it runs under `node --test` with a mock Supabase
// client.

// Per-field caps, matching the table's CHECK constraints.
export const INQUIRY_MAX_LENGTHS = {
  business_name: 200,
  contact_name: 200,
  email: 320,
  phone: 40,
  message: 4000,
};

// Submissions sent sooner than this after the form rendered are ignored.
export const INQUIRY_MIN_FILL_MS = 3000;

export function cleanInquiry(form) {
  const clean = {};
  for (const [key, max] of Object.entries(INQUIRY_MAX_LENGTHS)) {
    clean[key] = String(form[key] ?? "").trim().slice(0, max);
  }
  return clean;
}

// Loose check: something@something.something, no spaces.
export function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function buildInquiryRow(clean) {
  return {
    business_name: clean.business_name,
    contact_name: clean.contact_name,
    email: clean.email,
    phone: clean.phone || null,
    message: clean.message || null,
    status: "new",
  };
}

// Returns one of:
//   { result: "invalid", message }  show the message, keep the form
//   { result: "ignored" }           sent too fast after render; do nothing
//   { result: "submitted" }         inserted (or a honeypot hit, which only
//                                   pretends to succeed and inserts nothing)
// Throws if the insert fails.
export async function submitInquiry(supabase, form, { honeypot = "", renderedAt = 0, now = Date.now() } = {}) {
  if (String(honeypot).trim()) return { result: "submitted" };
  const clean = cleanInquiry(form);
  if (!clean.business_name || !clean.contact_name || !clean.email) {
    return { result: "invalid", message: "Please fill in your business name, your name, and your email." };
  }
  if (!isEmail(clean.email)) {
    return { result: "invalid", message: "Please enter a valid email address." };
  }
  if (now - renderedAt < INQUIRY_MIN_FILL_MS) return { result: "ignored" };
  const { error } = await supabase.from("advertise_inquiries").insert([buildInquiryRow(clean)]);
  if (error) throw error;
  return { result: "submitted" };
}
