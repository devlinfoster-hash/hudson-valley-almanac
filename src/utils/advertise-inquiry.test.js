// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { submitInquiry, cleanInquiry, buildInquiryRow, isEmail, INQUIRY_MAX_LENGTHS, INQUIRY_MIN_FILL_MS } from "./advertise-inquiry.js";

// Records every insert, like supabase.from(table).insert(rows).
function mockSupabase({ error = null } = {}) {
  const inserts = [];
  return {
    inserts,
    from(table) {
      return {
        insert(rows) {
          inserts.push({ table, rows });
          return Promise.resolve({ data: null, error });
        },
      };
    },
  };
}

const FORM = {
  business_name: "  Hilltop Farm Stand ",
  contact_name: " Sam Rivera ",
  email: " sam@example.com ",
  phone: "",
  message: "  ",
};
const NOW = 1_800_000_000_000;
const LATER = { renderedAt: NOW - INQUIRY_MIN_FILL_MS, now: NOW };

test("a valid form inserts one trimmed row with status new", async () => {
  const sb = mockSupabase();
  assert.deepEqual(await submitInquiry(sb, FORM, LATER), { result: "submitted" });
  assert.equal(sb.inserts.length, 1);
  assert.equal(sb.inserts[0].table, "advertise_inquiries");
  assert.deepEqual(sb.inserts[0].rows, [{
    business_name: "Hilltop Farm Stand",
    contact_name: "Sam Rivera",
    email: "sam@example.com",
    phone: null,
    message: null,
    status: "new",
  }]);
});

test("phone and message are kept when given", () => {
  const row = buildInquiryRow(cleanInquiry({ ...FORM, phone: "(518) 555-0100", message: "Featured, please." }));
  assert.equal(row.phone, "(518) 555-0100");
  assert.equal(row.message, "Featured, please.");
});

test("missing required fields are rejected without inserting", async () => {
  for (const key of ["business_name", "contact_name", "email"]) {
    const sb = mockSupabase();
    const out = await submitInquiry(sb, { ...FORM, [key]: " " }, LATER);
    assert.equal(out.result, "invalid");
    assert.equal(sb.inserts.length, 0);
  }
});

test("a bad email is rejected", async () => {
  const sb = mockSupabase();
  assert.equal((await submitInquiry(sb, { ...FORM, email: "sam at example" }, LATER)).result, "invalid");
  assert.equal(sb.inserts.length, 0);
  assert.equal(isEmail("a@b.co"), true);
  assert.equal(isEmail("a@b"), false);
});

test("the honeypot pretends to succeed and inserts nothing", async () => {
  const sb = mockSupabase();
  assert.deepEqual(await submitInquiry(sb, FORM, { ...LATER, honeypot: "http://spam" }), { result: "submitted" });
  assert.equal(sb.inserts.length, 0);
});

test("a submit too soon after render is ignored", async () => {
  const sb = mockSupabase();
  assert.deepEqual(await submitInquiry(sb, FORM, { renderedAt: NOW - 500, now: NOW }), { result: "ignored" });
  assert.equal(sb.inserts.length, 0);
});

test("fields are cut to the table's limits", () => {
  const clean = cleanInquiry({ ...FORM, message: "x".repeat(5000) });
  assert.equal(clean.message.length, INQUIRY_MAX_LENGTHS.message);
});

test("an insert error is thrown", async () => {
  const sb = mockSupabase({ error: new Error("rate limited") });
  await assert.rejects(submitInquiry(sb, FORM, LATER), /rate limited/);
});
