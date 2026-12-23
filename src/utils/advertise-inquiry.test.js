// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { sendInquiry, cleanInquiry, buildInquiryRow, INQUIRY_MAX_LENGTHS, INQUIRY_MIN_FILL_MS } from "./advertise-inquiry.js";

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
  business_name: "  Hilltop Farm ",
  contact_name: "Pat Example",
  email: " Pat@Example.com ",
  phone: "",
  message: "  Interested in Featured. ",
};
const NOW = 1_800_000_000_000;
const OK_TIMING = { renderedAt: NOW - INQUIRY_MIN_FILL_MS - 1, now: NOW };

test("sends a trimmed row with status new and nulls for blank optional fields", async () => {
  const sb = mockSupabase();
  const out = await sendInquiry(sb, FORM, OK_TIMING);
  assert.deepEqual(out, { result: "sent" });
  assert.equal(sb.inserts.length, 1);
  assert.equal(sb.inserts[0].table, "advertise_inquiries");
  assert.deepEqual(sb.inserts[0].rows, [{
    business_name: "Hilltop Farm",
    contact_name: "Pat Example",
    email: "pat@example.com",
    phone: null,
    message: "Interested in Featured.",
    status: "new",
  }]);
});

test("requires business name, your name and email", async () => {
  for (const key of ["business_name", "contact_name", "email"]) {
    const sb = mockSupabase();
    const out = await sendInquiry(sb, { ...FORM, [key]: "  " }, OK_TIMING);
    assert.equal(out.result, "invalid");
    assert.equal(sb.inserts.length, 0);
  }
});

test("rejects a bad email address", async () => {
  const sb = mockSupabase();
  const out = await sendInquiry(sb, { ...FORM, email: "pat@example" }, OK_TIMING);
  assert.equal(out.result, "invalid");
  assert.equal(sb.inserts.length, 0);
});

test("a filled honeypot pretends to succeed and inserts nothing", async () => {
  const sb = mockSupabase();
  assert.deepEqual(await sendInquiry(sb, FORM, { ...OK_TIMING, honeypot: "x" }), { result: "sent" });
  assert.equal(sb.inserts.length, 0);
});

test("a send right after render is ignored", async () => {
  const sb = mockSupabase();
  assert.deepEqual(await sendInquiry(sb, FORM, { renderedAt: NOW - 100, now: NOW }), { result: "ignored" });
  assert.equal(sb.inserts.length, 0);
});

test("an insert error is thrown so the page can show the email fallback", async () => {
  const sb = mockSupabase({ error: new Error("relation does not exist") });
  await assert.rejects(() => sendInquiry(sb, FORM, OK_TIMING));
});

test("fields are cut to their length caps", () => {
  const long = "x".repeat(5000);
  const clean = cleanInquiry({ business_name: long, contact_name: long, email: long, phone: long, message: long });
  for (const [key, max] of Object.entries(INQUIRY_MAX_LENGTHS)) assert.equal(clean[key].length, max);
  assert.equal(buildInquiryRow({ ...clean, phone: "", message: "" }).phone, null);
});
