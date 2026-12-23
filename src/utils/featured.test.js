import { test } from "node:test";
import assert from "node:assert/strict";
import { isPaidFeatured, paidFeaturedIds, featuredFirst } from "./featured.js";

test("isPaidFeatured: today or later counts, earlier or missing does not", () => {
  assert.equal(isPaidFeatured({ featured_until: "2027-12-31" }, "2027-01-15"), true);
  assert.equal(isPaidFeatured({ featured_until: "2027-01-15" }, "2027-01-15"), true);
  assert.equal(isPaidFeatured({ featured_until: "2027-01-14" }, "2027-01-15"), false);
  assert.equal(isPaidFeatured({ featured_until: null }, "2027-01-15"), false);
  assert.equal(isPaidFeatured({}, "2027-01-15"), false);
});

test("isPaidFeatured: the old boolean featured flag alone is not paid placement", () => {
  assert.equal(isPaidFeatured({ featured: true }, "2027-01-15"), false);
  assert.equal(isPaidFeatured({ featured: true, featured_until: null }, "2027-01-15"), false);
});

test("isPaidFeatured: rejects bad dates", () => {
  assert.equal(isPaidFeatured({ featured_until: "soon" }, "2027-01-15"), false);
  assert.equal(isPaidFeatured({ featured_until: "2027-12-31" }, null), false);
});

test("paidFeaturedIds lists only current paid listings", () => {
  const rows = [
    { id: 1, featured_until: "2027-06-01" },
    { id: 2, featured_until: "2026-06-01" },
    { id: 3, featured: true },
    { id: 4 },
  ];
  assert.deepEqual(paidFeaturedIds(rows, "2027-01-01"), [1]);
  assert.deepEqual(paidFeaturedIds(null, "2027-01-01"), []);
});

test("featuredFirst moves featured ids to the top and keeps the rest in order", () => {
  const rows = [{ id: 1, name: "A" }, { id: 2, name: "B" }, { id: 3, name: "C" }, { id: 4, name: "D" }];
  assert.deepEqual(featuredFirst(rows, [3]).map((r) => r.id), [3, 1, 2, 4]);
  assert.deepEqual(featuredFirst(rows, new Set([4, 2])).map((r) => r.id), [2, 4, 1, 3]);
  assert.deepEqual(featuredFirst(rows, []).map((r) => r.id), [1, 2, 3, 4]);
  assert.notEqual(featuredFirst(rows, []), rows);
});
