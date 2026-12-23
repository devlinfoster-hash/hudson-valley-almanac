// Build-time data snapshot.
//
// Fetches every published listing ONCE (paginated past PostgREST's 1,000-row
// server-side cap) and writes src/data/listings.json. Both the SSG route
// generation (src/data/build-data.js, consumed via getStaticPaths/loader in
// src/App.jsx) and scripts/generate-sitemap.mjs read from this snapshot — so the
// build makes a single deterministic pass over the data and never touches
// Supabase again during render. That immunises the build against a mid-build DB
// hiccup (which has bitten this site before).
//
// Reads the same VITE_SUPABASE_* env vars the app uses (available at build time
// on Vercel). If they're missing (e.g. a local build with no env), it writes an
// empty snapshot and warns instead of failing the build.
import { createClient } from "@supabase/supabase-js";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NON_GEOGRAPHIC_COUNTIES, countySlug } from "../src/catalog.js";
import { assertMapSnapshot, assertSupabaseEnvForCi } from "../src/utils/map-snapshot.js";
import { paidFeaturedIds } from "../src/utils/featured.js";

const OUT_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "data",
  "listings.json"
);

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

// Only the columns the SSG pages and sitemap actually render. This is an
// explicit allowlist — NOT select('*') — so PII columns on the listings table
// (email, submitter_name, submitter_email, first_contacted_email, ...) are never
// written into the snapshot, which becomes publicly-served static files. Keeps
// the snapshot (and the loader data inlined into each prerendered page) lean too.
const BASE_COLUMNS =
  "id, slug, name, description, category, county, town, established, tags, address, phone, website, hours, featured, created_at, verified_at, season_end, last_verified";
// featured_until (paid Featured placement, see src/utils/featured.js) is asked
// for separately so a database that doesn't have the column yet still builds:
// the fetch falls back to BASE_COLUMNS and nothing is Featured.
const COLUMNS = `${BASE_COLUMNS}, featured_until`;

// True for PostgREST's "column does not exist" error about featured_until.
function isMissingFeaturedUntil(err) {
  const text = `${err?.message || ""} ${err?.details || ""} ${err?.hint || ""}`;
  return (err?.code === "42703" || /does not exist/i.test(text)) && /featured_until/.test(text);
}

async function fetchPublishedListings(columns = COLUMNS) {
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const pageSize = 1000;
  const all = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("listings")
      .select(columns)
      .eq("status", "published")
      .not("slug", "is", null)
      .order("name", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
  }
  return all;
}

// News posts (public.news_posts). Only published posts whose publish_date has
// arrived (New York time) are written, so scheduled posts appear on the first
// rebuild on or after their date. If the fetch fails while the env vars are set,
// the build fails rather than publishing an empty /news.
const NEWS_OUT_PATH = resolve(dirname(OUT_PATH), "news.json");
const STATS_OUT_PATH = resolve(dirname(OUT_PATH), "site-stats.json");
// Books (public.books) for /books and the in-context book cards. Unlike news, a
// failed fetch here writes an empty list instead of failing the build.
const BOOKS_OUT_PATH = resolve(dirname(OUT_PATH), "books.json");

async function fetchBooks() {
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data, error } = await supabase
    .from("books")
    .select("slug, title, subtitle, blurb, section, group_label, status, cover, links, companion_url, counties, listing_tags, sort_order")
    .eq("published", true)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return data || [];
}

function todayInNewYork() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}

async function fetchNews() {
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data, error } = await supabase
    .from("news_posts")
    .select("slug, kind, publish_date, title, summary, body")
    .eq("status", "published")
    .lte("publish_date", todayInNewYork())
    .order("publish_date", { ascending: false })
    .order("id", { ascending: false });
  if (error) throw error;
  return data || [];
}

// Map data for /map (public.listings_map, a public view with coordinates).
// Written to its own JSON file that only the /map route fetches, lazily, so the
// rest of the site never downloads it. Explicit column allowlist, never
// select('*'): only the public columns the map page renders or filters on.
// Unlike books, a failed fetch, or fewer than MIN_MAP_LISTINGS rows, fails the
// build (exit 1) rather than shipping an empty map. Missing Supabase env also
// fails the build on Vercel/CI (VERCEL or CI set); only a local build or
// `npm run dev` writes an empty list, like the other snapshots.
const MAP_OUT_PATH = resolve(dirname(OUT_PATH), "listings-map.json");
const MAP_COLUMNS =
  "id, slug, name, category, tags, town, county, address, phone, website, hours, verification_status, is_online_or_statewide, latitude, longitude, location_precision";

async function fetchMapListings() {
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const pageSize = 1000;
  const all = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("listings_map")
      .select(MAP_COLUMNS)
      .not("slug", "is", null)
      .order("name", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
  }
  return all;
}

async function main() {
  let news = [];
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    try {
      news = await fetchNews();
      console.log(`[snapshot] ${news.length} news posts fetched.`);
    } catch (err) {
      console.error(`[snapshot] Failed to load news (${err.message}); failing the build.`);
      process.exit(1);
    }
  } else {
    console.warn(
      "[snapshot] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set; writing empty news."
    );
  }
  await mkdir(dirname(NEWS_OUT_PATH), { recursive: true });
  await writeFile(NEWS_OUT_PATH, JSON.stringify(news), "utf8");

  let books = [];
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    try {
      books = await fetchBooks();
      console.log(`[snapshot] ${books.length} books fetched.`);
    } catch (err) {
      console.warn(`[snapshot] Failed to load books (${err.message}); writing an empty list.`);
    }
  }
  await writeFile(BOOKS_OUT_PATH, JSON.stringify(books), "utf8");

  let mapListings = [];
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    try {
      mapListings = await fetchMapListings();
      assertMapSnapshot(mapListings);
      console.log(`[snapshot] ${mapListings.length} map listings fetched.`);
    } catch (err) {
      console.error(`[snapshot] ERROR: map snapshot (public.listings_map) failed: ${String(err.message).replace(/\.?$/, ".")} Failing the build.`);
      process.exit(1);
    }
  } else {
    // On Vercel/CI a missing URL or key is a misconfiguration, not a local build.
    try {
      assertSupabaseEnvForCi(process.env, { url: SUPABASE_URL, key: SUPABASE_ANON_KEY });
    } catch (err) {
      console.error(`[snapshot] ERROR: ${err.message} Failing the build.`);
      process.exit(1);
    }
    console.warn("[snapshot] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set (local build); writing empty map listings.");
  }

  let listings = [];
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    try {
      try {
        listings = await fetchPublishedListings(COLUMNS);
      } catch (err) {
        if (!isMissingFeaturedUntil(err)) throw err;
        console.warn("[snapshot] listings.featured_until doesn't exist yet; building with no paid Featured listings.");
        listings = await fetchPublishedListings(BASE_COLUMNS);
      }
      console.log(`[snapshot] ${listings.length} published listings fetched.`);
    } catch (err) {
      console.warn(
        `[snapshot] Failed to load listings (${err.message}); writing empty snapshot.`
      );
      listings = [];
    }
  } else {
    console.warn(
      "[snapshot] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set; writing empty snapshot."
    );
  }

  // listings_map has no season_end column, so map popups take it from the
  // published listings (by id). Missing or failed listings leave it null.
  const seasonEndById = new Map(listings.map((l) => [l.id, l.season_end ?? null]));
  mapListings = mapListings.map((l) => ({ ...l, season_end: seasonEndById.get(l.id) ?? null }));
  await writeFile(
    MAP_OUT_PATH,
    JSON.stringify({ generatedAt: new Date().toISOString(), listings: mapListings }),
    "utf8"
  );

  const payload = {
    generatedAt: new Date().toISOString(),
    listings,
  };

  await mkdir(dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, JSON.stringify(payload), "utf8");
  console.log(`[snapshot] Wrote ${OUT_PATH} (${listings.length} listings).`);

  // Tiny stats file the client bundle imports (listings.json is build-only and
  // far too big to ship): the home page stats line and the footer county count.
  // Counties exclude the non-geographic buckets (Statewide, Online). Zeros mean
  // no snapshot, and the UI falls back to count-free copy.
  const builtOn = todayInNewYork();
  const stats = {
    // Build date (New York), e.g. for the home page's weekly featured trail.
    builtOn,
    // Listings with paid Featured placement on the build date (featured_until
    // today or later). Pages sort these first and label them "Featured"; the
    // nightly rebuild drops a listing the day after its featured_until.
    paidFeaturedIds: paidFeaturedIds(listings, builtOn),
    listingCount: listings.length,
    countyCount: new Set(
      listings.map((l) => l.county).filter((c) => c && !NON_GEOGRAPHIC_COUNTIES.has(c))
    ).size,
    // Every county with a landing page, A-Z: the 404 page's county links (it has
    // no loader data, so it can't use the homepage's list).
    counties: [...new Set(
      listings.map((l) => l.county).filter((c) => c && !NON_GEOGRAPHIC_COUNTIES.has(c))
    )].sort().map((name) => ({ name, slug: countySlug(name) })),
  };
  await writeFile(STATS_OUT_PATH, JSON.stringify(stats), "utf8");
  console.log(`[snapshot] Wrote ${STATS_OUT_PATH} (${stats.listingCount} listings, ${stats.countyCount} counties).`);
}

main().catch((err) => {
  console.error("[snapshot] Unexpected error:", err);
  process.exit(1);
});
