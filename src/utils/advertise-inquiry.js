// The /advertise "Get started" form: field cleanup, basic spam checks, and the
// insert into public.advertise_inquiries (insert-only for the public, like
// listing_update_requests). Plain ESM so it runs under `node --test` with a
// mock Supabase client. There is no payment on the site: a PayPal invoice
// follows by email.
import { validateEmail } from "./email.js";

// Per-field length caps, matching the table's CHECK constraints.
export const INQUIRY_MAX_LENGTHS = {
  business_name: 200,
  contact_name: 200,
  email: 320,
  phone: 40,
  message: 2000,
};

// Sends sooner than this after the form rendered are ignored (bots).
export const INQUIRY_MIN_FILL_MS = 3000;

export function cleanInquiry(form) {
  const clean = {};
  for (const [key, max] of Object.entries(INQUIRY_MAX_LENGTHS)) {
    clean[key] = String(form?.[key] ?? "").trim().slice(0, max);
  }
  return clean;
}

// The row to insert. Optional fields that were left blank are stored as null.
export function buildInquiryRow(clean) {
  return {
    business_name: clean.business_name,
    contact_name: clean.contact_name,
    email: validateEmail(clean.email).email,
    phone: clean.phone || null,
    message: clean.message || null,
    status: "new",
  };
}

// Decide what a Send click does, then do it. Returns one of:
//   { result: "invalid", message }  show the message, keep the form open
//   { result: "ignored" }           sent too fast after render; do nothing
//   { result: "sent" }              inserted (or a honeypot hit, which only
//                                   pretends to succeed and inserts nothing)
// Throws if the insert fails, so the page can offer the email address instead.
export async function sendInquiry(supabase, form, { honeypot = "", renderedAt = 0, now = Date.now() } = {}) {
  if (String(honeypot).trim()) return { result: "sent" };
  const clean = cleanInquiry(form);
  if (!clean.business_name || !clean.contact_name || !clean.email) {
    return { result: "invalid", message: "Please fill in your business name, your name, and your email." };
  }
  if (!validateEmail(clean.email).valid) {
    return { result: "invalid", message: "Please check your email address." };
  }
  if (now - renderedAt < INQUIRY_MIN_FILL_MS) return { result: "ignored" };
  const { error } = await supabase.from("advertise_inquiries").insert([buildInquiryRow(clean)]);
  if (error) throw error;
  return { result: "sent" };
}
