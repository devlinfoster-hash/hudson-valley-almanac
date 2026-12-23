// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { isPaidFeatured, featuredFirst, newYorkDate } from "./featured.js";

const byName = (a, b) => a.name.localeCompare(b.name);

test("paid Featured while featured_until is today or later", () => {
  assert.equal(isPaidFeatured({ featured_until: "2026-12-23" }, "2026-12-23"), true);
  assert.equal(isPaidFeatured({ featured_until: "2027-12-23" }, "2026-12-23"), true);
  assert.equal(isPaidFeatured({ featured_until: "2026-12-22" }, "2026-12-23"), false);
});

test("no featured_until, or a bad one, is not paid Featured", () => {
  assert.equal(isPaidFeatured({}, "2026-12-23"), false);
  assert.equal(isPaidFeatured({ featured_until: null }, "2026-12-23"), false);
  assert.equal(isPaidFeatured({ featured_until: "soon" }, "2026-12-23"), false);
  assert.equal(isPaidFeatured(null, "2026-12-23"), false);
});

test("the old boolean featured flag alone is not paid Featured", () => {
  assert.equal(isPaidFeatured({ featured: true }, "2026-12-23"), false);
  assert.equal(isPaidFeatured({ featured: true, featured_until: null }, "2026-12-23"), false);
});

test("featuredFirst puts current paid listings first, each group in name order", () => {
  const listings = [
    { name: "Delta" },
    { name: "Charlie", featured_until: "2027-01-01" },
    { name: "Alpha" },
    { name: "Bravo", featured_until: "2026-12-01" }, // expired
    { name: "Echo", featured: true }, // old flag: no paid placement
    { name: "Able", featured_until: "2026-12-23" },
  ];
  assert.deepEqual(
    featuredFirst(listings, "2026-12-23", byName).map((l) => l.name),
    ["Able", "Charlie", "Alpha", "Bravo", "Delta", "Echo"]
  );
});

test("newYorkDate uses the New York calendar day", () => {
  assert.equal(newYorkDate("2026-12-24T03:00:00Z"), "2026-12-23");
  assert.equal(newYorkDate("2026-12-24T06:00:00Z"), "2026-12-24");
});
