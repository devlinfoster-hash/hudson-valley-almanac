import { useState, useEffect, useRef, useId, Component, Fragment, createContext, useContext } from "react";
import { Link, NavLink, Outlet, useParams, useSearchParams, useLocation, useLoaderData, useNavigate } from "react-router-dom";
import { Head } from "vite-react-ssg";
import { supabase } from "./supabase";
import { categories, getCategory, getCategoryForKey, categoryKeys, sortCategoriesByLabel, countySlug, SITE_ORIGIN, NON_GEOGRAPHIC_COUNTIES, SERVED_COUNTIES, NEWS_PAGE_SIZE, TAG_FILTERS } from "./catalog";
import { FARM_TRAILS, PUBLISHED_FARM_TRAILS, PUBLISHED_DAY_TRIP_TRAILS, PUBLISHED_BEVERAGE_TRAILS, PUBLISHED_THEME_TRAILS, farmTrailBySlug, farmTrailSlugs, featuredTrailFor } from "./data/farm-trails-index.js";
import { FARM_TRAIL_BODIES } from "./data/farm-trails-bodies.jsx";
import { NEWS_POSTS } from "./data/news.js";
import SITE_STATS from "./data/site-stats.json";
import FreezerFullContent from "./FreezerFullPage.jsx";
import { PYF_BASE, PYF_TOC, pyfPath, pyfDisplayTitle, PyfContents } from "./PutYourFarmGuide.jsx";
import "./styles.css";
import { SavedButton, useSavedIds } from "./SavedButton.jsx";
import { TripButton, useTrips } from "./TripButton.jsx";
import { currentTrip } from "./utils/trips.js";
import PwaPrompts from "./pwa/PwaPrompts.jsx";
import { BOOKS, booksForCounty, booksForListing } from "./data/books.js";
import { validateEmail, suggestEmailFix } from "./utils/email.js";
import { submitListing, FIELD_MAX_LENGTHS } from "./utils/submit-listing.js";
import { submitInquiry, INQUIRY_MAX_LENGTHS } from "./utils/advertise-inquiry.js";
import { isPaidFeatured, newYorkDate } from "./utils/featured.js";
import { websiteHref, telHref } from "./utils/map-listings.js";
import { localToday, isSeasonEnded } from "./utils/season.js";
import { sortSeasonEndedLast } from "./utils/fall-harvest.js";
import { BOOK_LINKS } from "./data/book-links.js";
import { ADMIN_STATUSES, canDeletePermanently, fetchAdminListings, setListingStatus, reopenListing, REOPENABLE_STATUSES, confirmDialogCopy, deleteListingPermanently, editFormFor, saveListingEdits } from "./utils/admin-listings.js";

// ---------------------------------------------------------------------------
// GA4 event helpers (inlined — no external file needed).
// index.html loads gtag.js with send_page_view:false; App() below fires the
// page_view on every route change. These helpers add the directory events.
// Every call no-ops safely if gtag is missing (ad blockers, dev, tag stripped).
// ---------------------------------------------------------------------------
function trackEvent(name, params = {}) {
  if (typeof window === "undefined" || typeof window.gtag !== "function") return;
  const clean = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")
  );
  window.gtag("event", name, clean);
}

function trackListingView(listing) {
  if (!listing) return;
  trackEvent("listing_view", {
    listing_slug: listing.slug,
    listing_name: listing.name,
    listing_category: listing.category,
    listing_county: listing.county,
    listing_town: listing.town,
  });
}

function trackCategoryView({ category, agOnly, resultCount }) {
  trackEvent("category_view", {
    listing_category: category || "all",
    working_farms_only: !!agOnly,
    result_count: resultCount,
  });
}

function trackSearch(term, resultCount) {
  const q = (term || "").trim();
  if (q.length < 2) return;
  trackEvent("search", { search_term: q, result_count: resultCount });
}

// Key conversion events. These fire on the actual click handler BEFORE the
// browser navigates so they're not lost to page unload — gtag.js ships them via
// navigator.sendBeacon, and the outbound website link opens in a new tab anyway.
// Mark outbound_listing_click, directory_contact_click, and newsletter_signup as
// key events in the GA4 Admin UI (Claude can't set that flag — see report).

// The core "directory did its job" event: a real visit sent to a producer's site.
function trackOutboundListingClick(listing) {
  if (!listing) return;
  trackEvent("outbound_listing_click", {
    listing_slug: listing.slug,
    county: listing.county,
    category: listing.category,
  });
}

// Phone (tel:) or claim/update (mailto:) click on a listing page. type: phone|email
function trackContactClick(listing, type) {
  if (!listing) return;
  trackEvent("directory_contact_click", { listing_slug: listing.slug, type });
}

// Successful newsletter insert (fired from <NewsletterSignup>, on success only).
function trackNewsletterSignup(source) {
  trackEvent("newsletter_signup", { source });
}

// Cross-funnel click toward the MeanderNY ecosystem (e.g. the free 1863 book
// card). placement is where the link lives, e.g. "1863-book".
function trackMeanderNYClick(placement) {
  trackEvent("outbound_meanderny_click", { placement });
}

// Lets a clickable non-button element (role="button" + tabIndex) be activated
// by keyboard the way a real <button> is — Enter and Space.
function handleKeyActivate(e, fn) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn();
  }
}

function linkifyDescription(text) {
  if (!text) return null;
  const urlRegex = /(?<!@)(https?:\/\/\S+|(?:[a-zA-Z0-9-]+\.)+(?:com|org|net|edu|gov|io|co|farm|store|shop)(?:\/\S*)?)/gi;
  const parts = [];
  let lastIndex = 0;
  let match;
  let key = 0;
  while ((match = urlRegex.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    const url = match[0];
    const href = url.startsWith("http") ? url : "https://" + url;
    parts.push(
      <a key={key++} href={href} target="_blank" rel="noreferrer" style={{ color: "#C4862D", textDecoration: "underline" }}>
        {url}
      </a>
    );
    lastIndex = match.index + url.length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

// The county line and county counts are generated from SERVED_COUNTIES
// (src/catalog.js), so the number always matches the list.
export const TOPBAR_TEXT = `${SERVED_COUNTIES.join(" · ")} Counties`;
const FOOTER_COUNTIES = `Serving ${SERVED_COUNTIES.length} counties across the Hudson Valley and the adjacent Catskill highlands`;
// The listing count comes from the build-time snapshot (scripts/snapshot.mjs),
// so it refreshes on every build. Zero means no snapshot (e.g. a local build
// with no Supabase env), so fall back to count-free copy rather than print "0".
const HERO_TAGLINE = SITE_STATS.listingCount
  ? `${SITE_STATS.listingCount.toLocaleString("en-US")} farm stands, orchards, cideries, markets, and makers across ${SERVED_COUNTIES.length} counties. Free, and checked against state records and each business's own site wherever possible.`
  : "The Hudson Valley's directory of farms, makers, markets & stewards";
// The same snapshot count, formatted for the home and About page copy and meta
// descriptions ("2,830"). Empty when there's no snapshot, so each use falls
// back to count-free wording. The category count is the number of tiles in
// src/catalog.js and the county count is SERVED_COUNTIES, as in the footer.
const LISTING_COUNT = SITE_STATS.listingCount ? SITE_STATS.listingCount.toLocaleString("en-US") : "";
const HOME_DESCRIPTION = LISTING_COUNT
  ? `A directory of working farms, makers, and producers across the Hudson Valley. ${LISTING_COUNT} listings across ${categories.length} categories in ${SERVED_COUNTIES.length} counties, with a focus on farm-licensed producers who grow what they sell.`
  : `A directory of working farms, makers, and producers across ${SERVED_COUNTIES.length} Hudson Valley counties, with a focus on farm-licensed producers who grow what they sell.`;
const ABOUT_DESCRIPTION = `A free, hand-checked guide to ${LISTING_COUNT ? LISTING_COUNT + " " : ""}farm stands, orchards, cideries, markets, and makers across the Hudson Valley, Catskills, and Capital Region.`;

// Towns that aren't a place. Left out of the Towns dropdown, and never at the
// top of the default home page order (with the non-geographic counties).
const NON_PLACE_TOWNS = new Set(["Regional", "Countywide", "Statewide", "Online"]);

// DB categories that lead the default home page order (see HomePage).
const PRIORITY_CATEGORIES = new Set([
  "animals", "artisanfood", "food", "seeds", "maple", "craftbeverages", "markets",
  "fiber", "forage", "apothecary", "artisan", "feed", "outdoor",
]);

// Home page quick filters: a category tile, a search, or both (a search within
// a category).
// The search box treats " OR " (capitalized) as "match any of these terms".
const QUICK_FILTERS = [
  { label: "Orchards & Pick-Your-Own", icon: "🍎", q: "orchard OR pick-your-own OR u-pick" },
  { label: "Buy Meat Direct", icon: "🥩", category: "animals", q: "beef OR pork OR lamb OR chicken OR poultry OR turkey OR goat OR meat OR shares" },
  { label: "Cideries & Breweries", icon: "🍺", category: "craftbeverages" },
  { label: "Farmers' Markets", icon: "🧺", category: "markets" },
  { label: "Maple & Honey", icon: "🍁", category: "maple" },
  { label: "Farm Stands", icon: "🌾", q: "farm stand OR farmstand" },
];
// Listing columns the public pages read from Supabase (homepage grid and the
// listing-page live fallback). An explicit allowlist, never select("*"): the
// anon key can read every column of a published row, and the table holds
// private columns (email, submitter_*, first_contacted_*, review_note) that
// must not be sent to visitors. Add a column here only when the UI renders it.
const PUBLIC_LISTING_COLUMNS =
  "id, slug, name, description, category, county, town, established, tags, address, phone, website, hours, featured, featured_until, verified_at, season_end, last_verified";

// The admin dashboard's columns live in src/utils/admin-listings.js.

const CONTACT_EMAIL = "hello@hudsonvalleyalmanac.com";
const FACEBOOK_URL = "https://www.facebook.com/1072963332575328";

// The footer's navigation links. Each entry is an internal route (`to`), an
// external/mailto link (`href`), or the Submit a Listing button (`submit`). The
// footer adds its footer-only Facebook link after Contact Us. The header has
// its own shorter list (HEADER_LINKS, next to TopNav).
const NAV_LINKS = [
  { label: "Guides & Books", to: "/guides" },
  { label: "Farm Trails", to: "/farm-trails" },
  { label: "Beverage Trails", to: "/beverage-trails" },
  { label: "Explore by Theme", to: "/explore-by-theme" },
  { label: "Fire Towers", to: "/fire-towers" },
  { label: "Fall Harvest", to: "/fall-harvest" },
  { label: "Put Your Farm on the Map", to: "/put-your-farm-on-the-map" },
  { label: "About", to: "/about" },
  { label: "Advertise", to: "/advertise" },
  { label: "Books", to: "/books" },
  { label: "News", to: "/news" },
  { label: "Contact Us", href: `mailto:${CONTACT_EMAIL}` },
  { label: "Submit a Listing", submit: true },
];

// Top-level error boundary so an unexpected render error (or a thrown failure
// while building the page) shows a graceful message instead of a blank screen.
class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error, info) {
    console.error("Render error:", error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ fontFamily: "'Lora', Georgia, serif", background: "#EFF0E8", minHeight: "100vh", color: "#1A2B3C", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ background: "#F5F6F0", border: "2px solid #1C3A5E", padding: 40, maxWidth: 480, textAlign: "center" }}>
            <div style={{ fontFamily: "'Libre Baskerville',serif", fontSize: 24, fontWeight: 700, marginBottom: 8 }}>Something went wrong</div>
            <p style={{ color: "#4A6472", fontStyle: "italic", marginBottom: 24 }}>We hit an unexpected error loading this page. Please try reloading.</p>
            <a href="/" style={{ display: "inline-block", background: "#1C3A5E", color: "#EFF0E8", padding: "11px 28px", fontFamily: "'DM Mono',monospace", fontSize: 12, letterSpacing: "0.12em", textTransform: "uppercase", textDecoration: "none" }}>Reload the directory</a>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Opens the site-wide SubmitForm modal (owned by Layout). Every "Submit a
// Listing" entry point (TopNav, Footer, News CTA, About, home sidebar) calls it.
const SubmitFormContext = createContext(() => {});
const useOpenSubmitForm = () => useContext(SubmitFormContext);

// Root layout: GA4 page_view tracking, the SubmitForm modal,
// and the <Outlet> every route renders into. With vite-react-ssg this is the parent route element —
// the page_view effect below runs once per real navigation across all pages.
function Layout() {
  const location = useLocation();
  const [showSubmit, setShowSubmit] = useState(false);

  // SPA page_view tracking: gtag.js only auto-logs the first load, so we send
  // a GA4 page_view on every React Router location change (and the initial
  // mount). Initial auto page_view is disabled via send_page_view:false in
  // index.html, so this is the single source of truth for page_views. The
  // effect runs after hydration, so a fresh prerendered load fires exactly one
  // page_view (not zero, not two).
  //
  // The live search term lives in the ?q= param and is updated on every
  // keystroke, so depending on the full location.search would log a page_view
  // per character typed. We build a navigation key from the pathname plus all
  // search params EXCEPT q, so page_view fires only on real navigations
  // (route, category, county, town, ag) and not while someone is searching.
  const navParams = new URLSearchParams(location.search);
  navParams.delete("q");
  const pageViewKey = location.pathname + "?" + navParams.toString();
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.gtag !== "function") return;
    window.gtag("event", "page_view", {
      page_path: location.pathname + location.search,
      page_location: window.location.href,
      page_title: document.title,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageViewKey]);

  return (
    <ErrorBoundary>
      <SubmitFormContext.Provider value={() => setShowSubmit(true)}>
        <TopNav />
        <Outlet />
        {showSubmit && <SubmitForm onClose={() => setShowSubmit(false)} />}
        <PwaPrompts />
      </SubmitFormContext.Provider>
    </ErrorBoundary>
  );
}

// Route table consumed by vite-react-ssg (src/main.jsx). Dynamic routes declare
// getStaticPaths() to enumerate the concrete URLs to prerender and loader() to
// supply each page's data at build time — both pull from the build-only snapshot
// (src/data/build-data.js), which is dynamically imported so it (and the listings
// JSON) never ships to the browser. /admin is excluded from prerendering in
// vite.config.js (ssgOptions.includedRoutes).
export const routes = [
  {
    path: "/",
    element: <Layout />,
    children: [
      {
        index: true,
        Component: HomePage,
        async loader() {
          if (!import.meta.env.SSR) return null;
          return (await import("./data/build-data.js")).homeLoader();
        },
      },
      { path: "fire-towers", Component: FireTowersPage },
      { path: "freezer-full", Component: FreezerFullPage },
      { path: "about", Component: AboutPage },
      { path: "advertise", Component: AdvertisePage },
      { path: "books", Component: BooksPage },
      { path: "news", Component: NewsIndexPage },
      {
        path: "news/page/:page",
        Component: NewsIndexPage,
        // Page 1 is /news itself; only pages 2..N get their own URL.
        getStaticPaths() {
          const pages = Math.ceil(NEWS_POSTS.length / NEWS_PAGE_SIZE);
          return Array.from({ length: Math.max(pages - 1, 0) }, (_, i) => `news/page/${i + 2}`);
        },
      },
      {
        path: "news/:slug",
        Component: NewsPostPage,
        getStaticPaths() {
          return NEWS_POSTS.map((p) => `news/${p.slug}`);
        },
      },
      { path: "guides", Component: GuidesIndexPage },
      { path: "farm-trails", Component: FarmTrailsIndexPage },
      { path: "beverage-trails", Component: BeverageTrailsIndexPage },
      { path: "explore-by-theme", Component: ThemeTrailsIndexPage },
      { path: "put-your-farm-on-the-map", Component: PutYourFarmOnTheMapPage },
      {
        path: "put-your-farm-on-the-map/:section",
        // Lazy route: the guide text (src/data/put-your-farm-guide.json) loads
        // in its own chunk, so it isn't in every page's bundle.
        lazy: () => import("./PutYourFarmSection.jsx").then((m) => ({ Component: m.default })),
        getStaticPaths() {
          return PYF_TOC.map((t) => `put-your-farm-on-the-map/${t.slug}`);
        },
      },
      {
        path: "fall-harvest",
        Component: FallHarvestPage,
        async loader() {
          if (!import.meta.env.SSR) return null;
          return (await import("./data/build-data.js")).fallHarvestLoader();
        },
      },
      {
        path: "farm-trails/:slug",
        Component: FarmTrailGuidePage,
        // Local guide data (not the Supabase snapshot), so this can resolve the
        // published slugs synchronously — vite-react-ssg prerenders each one.
        getStaticPaths() {
          return farmTrailSlugs().map((s) => `farm-trails/${s}`);
        },
      },
      { path: "admin", Component: AdminPage },
      // Map discovery page. Lazy route: its code (and Leaflet, which it loads
      // only on the client) stays out of every other page's bundle.
      { path: "map", lazy: () => import("./map/MapPage.jsx").then((m) => ({ Component: m.default })) },
      { path: "saved", lazy: () => import("./SavedPage.jsx").then((m) => ({ Component: m.default })) },
      { path: "trip", lazy: () => import("./TripPage.jsx").then((m) => ({ Component: m.default })) },
      // County, category and county×category pages. Long ones are split into
      // pages of COLLECTION_PAGE_SIZE: page 1 is the base URL, pages 2..N live
      // at <base>/page/<n>, each prerendered with real links to its listings.
      {
        path: "county/:countySlug",
        Component: CountyPage,
        async getStaticPaths() {
          if (!import.meta.env.SSR) return [];
          return (await import("./data/build-data.js")).countyPaths();
        },
        async loader({ params }) {
          if (!import.meta.env.SSR) return null;
          return (await import("./data/build-data.js")).countyLoader(params.countySlug);
        },
      },
      {
        path: "county/:countySlug/page/:page",
        Component: CountyPage,
        async getStaticPaths() {
          if (!import.meta.env.SSR) return [];
          return (await import("./data/build-data.js")).countyPagePaths();
        },
        async loader({ params }) {
          if (!import.meta.env.SSR) return null;
          return (await import("./data/build-data.js")).countyLoader(params.countySlug, params.page);
        },
      },
      {
        path: "category/:categorySlug",
        Component: CategoryPage,
        async getStaticPaths() {
          if (!import.meta.env.SSR) return [];
          return (await import("./data/build-data.js")).categoryPaths();
        },
        async loader({ params }) {
          if (!import.meta.env.SSR) return null;
          return (await import("./data/build-data.js")).categoryLoader(params.categorySlug);
        },
      },
      {
        path: "category/:categorySlug/page/:page",
        Component: CategoryPage,
        async getStaticPaths() {
          if (!import.meta.env.SSR) return [];
          return (await import("./data/build-data.js")).categoryPagePaths();
        },
        async loader({ params }) {
          if (!import.meta.env.SSR) return null;
          return (await import("./data/build-data.js")).categoryLoader(params.categorySlug, params.page);
        },
      },
      {
        path: "county/:countySlug/:categorySlug",
        Component: ComboPage,
        async getStaticPaths() {
          if (!import.meta.env.SSR) return [];
          return (await import("./data/build-data.js")).comboPaths();
        },
        async loader({ params }) {
          if (!import.meta.env.SSR) return null;
          return (await import("./data/build-data.js")).comboLoader(
            params.countySlug,
            params.categorySlug
          );
        },
      },
      {
        path: "county/:countySlug/:categorySlug/page/:page",
        Component: ComboPage,
        async getStaticPaths() {
          if (!import.meta.env.SSR) return [];
          return (await import("./data/build-data.js")).comboPagePaths();
        },
        async loader({ params }) {
          if (!import.meta.env.SSR) return null;
          return (await import("./data/build-data.js")).comboLoader(
            params.countySlug,
            params.categorySlug,
            params.page
          );
        },
      },
      {
        path: "listing/:slug",
        Component: ListingPage,
        async getStaticPaths() {
          if (!import.meta.env.SSR) return [];
          return (await import("./data/build-data.js")).listingPaths();
        },
        async loader({ params }) {
          if (!import.meta.env.SSR) return null;
          return (await import("./data/build-data.js")).listingLoader(params.slug);
        },
      },
      // Legacy /listings/:slug alias. vercel.json now 301s it to the singular
      // /listing/:slug at the edge, so crawlers and cold loads never see this
      // route as a second 200 URL for the same listing. It stays in the table as
      // a client-side safety net (an in-app <Link> to the plural path, or a
      // deploy where the redirect is missing): not prerendered, so it renders
      // client-side and falls back to a live Supabase fetch, with its canonical
      // pointing at /listing/:slug either way.
      { path: "listings/:slug", Component: ListingPage },
      // Prerendered only so the build has a 404 page to ship: the build moves
      // it to dist/404.html, which Vercel serves, with a 404 status, for every
      // URL that has no prerendered page. "*" renders the same page client-side.
      { path: "404", Component: NotFoundPage },
      { path: "*", Component: NotFoundPage },
    ],
  },
];

// Per-page document head (render-time, via vite-react-ssg's <Head> = react-helmet).
// This lands in the static HTML so crawlers and social scrapers — which don't run
// JS — read page-specific title/description/canonical/OG instead of the generic
// site-level fallback in index.html.
// Clamp a description for the meta/OG/Twitter tags: collapse whitespace and cut
// at a word boundary near `max` chars (with an ellipsis if truncated). Listing
// descriptions can run long; search snippets render ~155 chars, so trimming here
// keeps the plain <meta name="description"> snippet-sized and identical across the
// plain/OG/Twitter tags for a page.
function clampDescription(text, max = 160) {
  const s = (text || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 40 ? cut.slice(0, lastSpace) : cut).replace(/[\s.,;:!?-]+$/, "") + "…";
}

const OG_IMAGE = `${SITE_ORIGIN}/og-image.png`;
// `noindex` is for pages that resolve to no content (a listing slug that isn't
// in the database). Those must not carry a canonical either: pointing one at the
// homepage tells Google this URL is a duplicate of "/" rather than a dead end,
// which is how empty URLs end up reported as redirects instead of 404s.
export function PageMeta({ title, description, canonical, ogType = "website", noindex = false }) {
  const desc = (description || "").replace(/\s+/g, " ").trim().slice(0, 300);
  return (
    <Head>
      <title>{title}</title>
      {noindex ? <meta name="robots" content="noindex" /> : null}
      {desc ? <meta name="description" content={desc} /> : null}
      {canonical && !noindex ? <link rel="canonical" href={canonical} /> : null}
      <meta property="og:title" content={title} />
      {desc ? <meta property="og:description" content={desc} /> : null}
      <meta property="og:type" content={ogType} />
      {canonical ? <meta property="og:url" content={canonical} /> : null}
      <meta property="og:image" content={OG_IMAGE} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      {desc ? <meta name="twitter:description" content={desc} /> : null}
      <meta name="twitter:image" content={OG_IMAGE} />
    </Head>
  );
}

// A single listing result card, linking to its /listing/:slug page. Shared by the
// homepage and the county/category/combo landing pages so they render identical
// markup from the same shape of data. A paid Featured listing (/advertise) gets
// FeaturedCard instead.
function ResultCard({ d }) {
  if (d.paid_featured || isPaidFeatured(d, newYorkDate())) return <FeaturedCard d={d} />;
  // d.category is a raw DB value; resolve it to its tile (handles multi-key
  // tiles like agency/professional -> "Agencies & Professional Services").
  const cat = getCategoryForKey(d.category);
  return (
    <Link to={`/listing/${d.slug}`} className="listing-card">
      <div className="listing-card-top">
        <div>
          <div className="listing-name">{d.name}</div>
          <div className="listing-meta">{cat ? cat.icon : ""} {cat ? cat.label : ""} - {d.town}, {d.county} Co.{d.established ? " - Est. " + d.established : ""}</div>
        </div>
      </div>
      {/* Plain text, not linkifyDescription: the whole card is already a link,
          and a link inside a link is invalid HTML that the browser splits
          apart, so the prerendered card no longer matched React's on hydration
          (React error #418). The listing page itself links the URLs. */}
      <p className="listing-desc">{d.description}</p>
      <div className="tag-row">{(d.tags || []).map((t) => <span key={t} className="tag">{t}</span>)}</div>
      <div className="hours-line"><Hours hours={d.hours} seasonEnd={d.season_end} /></div>
    </Link>
  );
}

// The label on every paid Featured listing: says plainly that the placement is paid.
function FeaturedBadge() {
  return (
    <span className="featured-badge">
      <span className="featured-badge-name">Featured</span>
      <span className="featured-badge-note">Paid placement</span>
    </span>
  );
}

// A paid Featured listing's card: the badge, the full description, and the
// website, phone and hours up front. Not one big link like ResultCard, so the
// website and phone can be links of their own; the name links to the listing
// page and stretches over the card (see .featured-card-link). `sample` is the
// example card on /advertise, labeled as not a real business, with no links.
function FeaturedCard({ d, sample = false }) {
  const cat = getCategoryForKey(d.category);
  const web = websiteHref(d.website);
  const tel = telHref(d.phone);
  const shownWebsite = (d.website || "").replace(/^https?:\/\//i, "").replace(/\/$/, "");
  return (
    <div className={`listing-card is-featured${sample ? " is-sample" : ""}`}>
      {sample ? <p className="featured-sample-label">Sample listing, not a real business</p> : null}
      <FeaturedBadge />
      <div className="listing-card-top">
        <div>
          {sample
            ? <div className="listing-name">{d.name}</div>
            : <Link to={`/listing/${d.slug}`} className="listing-name featured-card-link">{d.name}</Link>}
          <div className="listing-meta">{d.meta ?? `${cat ? cat.icon : ""} ${cat ? cat.label : ""} - ${d.town}, ${d.county} Co.${d.established ? " - Est. " + d.established : ""}`}</div>
        </div>
      </div>
      <p className="listing-desc">{d.description}</p>
      {d.website || d.phone || d.hours ? (
        <dl className="featured-contact">
          {d.website ? <><dt>Website</dt><dd>{web && !sample ? <a href={web} target="_blank" rel="noopener noreferrer">{shownWebsite}</a> : shownWebsite}</dd></> : null}
          {d.phone ? <><dt>Phone</dt><dd>{tel && !sample ? <a href={tel}>{d.phone}</a> : d.phone}</dd></> : null}
          {d.hours ? <><dt>Hours</dt><dd><Hours hours={d.hours} seasonEnd={d.season_end} /></dd></> : null}
        </dl>
      ) : null}
      <div className="tag-row">{(d.tags || []).map((t) => <span key={t} className="tag">{t}</span>)}</div>
    </div>
  );
}

// The visitor's local date ("YYYY-MM-DD"), or null until mounted. Read in the
// browser after hydration, never at build time, so prerendered HTML doesn't bake
// in the build date and hydration matches.
function useLocalToday() {
  const [today, setToday] = useState(null);
  useEffect(() => { setToday(localToday()); }, []);
  return today;
}

// A listing's hours text, softened with a "Season ended" label when season_end
// is before today (local, date-only).
function Hours({ hours, seasonEnd }) {
  const today = useLocalToday();
  if (!hours || !isSeasonEnded(seasonEnd, today)) return hours || null;
  return <><span className="hours-ended">{hours}</span> <span className="season-ended">Season ended</span></>;
}

// Plain responsive grid of ResultCards — no client-side pagination. Used on the
// statically-prerendered county/category/combo pages, where every listing on
// the page is intentionally present in the static HTML for SEO/crawlability.
// Long sets are split across real URLs instead (see CollectionPager).
function ResultsGrid({ listings }) {
  return (
    <div className="results-grid">
      {listings.map((d) => <ResultCard key={d.id} d={d} />)}
    </div>
  );
}

// Homepage results page size. The homepage fetches and filters the *entire*
// live directory client-side (1,400+ listings), unlike the prerendered
// county/category pages, so — unlike ResultsGrid above — this one paginates:
// rendering all 1,400+ cards into the DOM at once (regardless of filter) blew
// the page out to 300,000+ px tall and tanked mobile load time. The homepage
// isn't part of getStaticPaths (it's client-fetched), so there's no static
// HTML / SEO content to preserve here — pagination is a pure win.
const RESULTS_PAGE_SIZE = 30;
function PaginatedResultsGrid({ listings, resetKey }) {
  const [visibleCount, setVisibleCount] = useState(RESULTS_PAGE_SIZE);
  useEffect(() => { setVisibleCount(RESULTS_PAGE_SIZE); }, [resetKey]);
  const visible = listings.slice(0, visibleCount);
  const remaining = listings.length - visible.length;
  return (
    <>
      <div className="results-grid">
        {visible.map((d) => <ResultCard key={d.id} d={d} />)}
      </div>
      {remaining > 0 && (
        <div className="load-more-row">
          <button type="button" className="btn-primary load-more-btn" onClick={() => setVisibleCount((v) => v + RESULTS_PAGE_SIZE)}>
            Load {Math.min(RESULTS_PAGE_SIZE, remaining)} More
          </button>
          <span className="load-more-count">{remaining} more {remaining === 1 ? "result" : "results"}</span>
        </div>
      )}
    </>
  );
}

// "Latest from the Almanac": the newest Pick of the Day (slug "pick-...") plus
// the two newest other posts. Without a pick it shows the three newest posts;
// with no posts it renders nothing. NEWS_POSTS is already newest-first.
function LatestNewsStrip() {
  const isPick = (p) => p.slug.startsWith("pick-");
  const pick = NEWS_POSTS.find(isPick);
  const others = NEWS_POSTS.filter((p) => !isPick(p)).slice(0, pick ? 2 : 3);
  const cards = pick ? [pick, ...others] : others;
  if (!cards.length) return null;
  return (
    <section className="latest-strip" aria-labelledby="latest-strip-title">
      <div className="latest-strip-head">
        <h2 id="latest-strip-title" className="latest-strip-title">Latest from the Almanac</h2>
        <Link to="/news" className="back-link">See all news →</Link>
      </div>
      <div className="latest-grid">
        {cards.map((p) => (
          <article key={p.slug} className="latest-card">
            <div className="news-date">{isPick(p) ? "Almanac Pick of the Day" : p.date}</div>
            <h3 className="latest-card-title"><Link to={`/news/${p.slug}`}>{p.title}</Link></h3>
            <p className="latest-card-summary">{p.summary}</p>
            <Link to={`/news/${p.slug}`} className="back-link" aria-label={`Read more: ${p.title}`}>Read more →</Link>
          </article>
        ))}
      </div>
    </section>
  );
}

// "Plan a Saturday": one featured trail (seasonal pool, rotating weekly, picked
// from the build date so the prerendered HTML and hydration match), plus the
// three trail indexes and a link to the theme guides.
function PlanASaturday() {
  const trail = featuredTrailFor(SITE_STATS.builtOn || new Date().toISOString().slice(0, 10));
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const links = [
    { to: "/farm-trails", name: "Farm Trails", sub: plural(PUBLISHED_DAY_TRIP_TRAILS.length, "day trip") },
    { to: "/beverage-trails", name: "Beverage Trails", sub: plural(PUBLISHED_BEVERAGE_TRAILS.length, "trail") },
    { to: "/fire-towers", name: "Fire Towers", sub: "Climb the region's fire towers" },
  ];
  return (
    <section className="saturday" aria-labelledby="saturday-title">
      <h2 id="saturday-title" className="latest-strip-title">Plan a Saturday</h2>
      <div className="saturday-grid">
        {trail && (
          <article className="saturday-feature">
            <div className="trail-card-area">{trail.area}</div>
            <h3 className="saturday-feature-title">{trail.title}</h3>
            <p className="trail-card-blurb">{trail.blurb}</p>
            <Link to={`/farm-trails/${trail.slug}`} className="btn-primary saturday-feature-btn">See the trail</Link>
          </article>
        )}
        <div className="saturday-side">
          {links.map((l) => (
            <Link key={l.to} to={l.to} className="trail-card saturday-link">
              <span className="saturday-link-name">{l.name}</span>
              <span className="trail-card-area">{l.sub}</span>
            </Link>
          ))}
          <Link to="/explore-by-theme" className="back-link saturday-theme">or explore by theme →</Link>
          <Link to="/guides" className="back-link saturday-theme">all guides &amp; books →</Link>
        </div>
      </div>
    </section>
  );
}

// The homepage's way into /map: a search that opens the map with ?q=, an
// "Explore the map" link, and "Near me", which asks for the location only when
// tapped and opens /map?near=lat,lng (rounded to ~1 km, as /map itself does).
// Nothing here touches window/navigator during render, so it prerenders.
function MapEntry() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [geo, setGeo] = useState({ status: "idle", message: "" });

  function submit(e) {
    e.preventDefault();
    const q = text.trim();
    navigate(q ? `/map?${new URLSearchParams({ q })}` : "/map");
  }

  function nearMe() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeo({ status: "error", message: "Your browser can't share its location." });
      return;
    }
    setGeo({ status: "locating", message: "" });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo({ status: "idle", message: "" });
        navigate(`/map?near=${pos.coords.latitude.toFixed(2)},${pos.coords.longitude.toFixed(2)}`);
      },
      (err) => {
        const message =
          err.code === 1 ? "Location permission was denied." : err.code === 3 ? "Finding your location timed out." : "Couldn't find your location.";
        setGeo({ status: "error", message });
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 }
    );
  }

  return (
    <div className="map-entry">
      <form className="map-entry-search" role="search" onSubmit={submit}>
        <input
          type="search"
          className="map-entry-input"
          aria-label="Search the map"
          placeholder="Search farms, markets, makers — name, town, county or ZIP"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="map-entry-btn">Search</button>
      </form>
      <div className="map-entry-actions">
        <Link to="/map" className="map-entry-btn map-entry-explore">🗺️ Explore the map</Link>
        <button type="button" className="map-entry-btn map-entry-near" onClick={nearMe} disabled={geo.status === "locating"}>
          {geo.status === "locating" ? "Locating…" : "📍 Near me"}
        </button>
      </div>
      {geo.status === "error" && <p className="map-entry-error" role="alert">{geo.message}</p>}
    </div>
  );
}

// Real links to every county and category landing page, in the static HTML.
// `data` is the homepage loader's list (only pages that exist, with counts).
// Without it (the 404 page), counties come from the build's site-stats.json,
// which the browser bundle imports too, so the 404 page hydrates with the same
// list; SERVED_COUNTIES covers a build with no snapshot.
const SITE_COUNTIES = Array.isArray(SITE_STATS.counties) && SITE_STATS.counties.length
  ? SITE_STATS.counties
  : SERVED_COUNTIES.map((name) => ({ name, slug: countySlug(name) }));

function DirectoryLinks({ data, headingLevel = "h2" }) {
  const Heading = headingLevel;
  const cats = sortCategoriesByLabel(data?.categories || categories.map((c) => ({ id: c.id, label: c.label, icon: c.icon })));
  const counties = data?.counties || SITE_COUNTIES;
  return (
    <section className="directory-links" aria-label="Browse the directory">
      <div className="landing-crosslinks">
        <Heading className="landing-crosslinks-label">Browse by category</Heading>
        <div className="chip-row">
          {cats.map((c) => (
            <Link key={c.id} className="chip" to={`/category/${c.id}`}>
              <span>{c.icon} {c.label}</span>{c.count ? <span className="chip-count">{c.count}</span> : null}
            </Link>
          ))}
        </div>
      </div>
      <div className="landing-crosslinks">
        <Heading className="landing-crosslinks-label">Browse by county</Heading>
        <div className="chip-row">
          {counties.map((c) => (
            <Link key={c.slug} className="chip" to={`/county/${c.slug}`}>
              <span>{c.name} County</span>{c.count ? <span className="chip-count">{c.count}</span> : null}
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

// The homepage's two rows of quick category links, between the hero and the
// results. Real links (to /category/:id, the DirectoryLinks pattern, or to a
// published theme guide), so they are in the prerendered HTML. Shopper labels
// have no category of their own: they point at a theme guide or at the
// category most of those listings are filed under, and keep the icon the hero
// quick filter uses for them. Homesteader labels are existing categories and
// use their own icons, except Feed & Supply, which takes 🌽 so it doesn't
// repeat Farm Stands' 🌾. "Rural Health & Wellness" is the Health & Wellness
// category under a homesteader-facing label.
const QUICK_CATEGORY_ROWS = [
  { label: "For shoppers", items: [
    { label: "Buy Meat Direct", to: "/farm-trails/buy-meat-direct-quarters-halves-and-shares", icon: "🥩" },
    { label: "Cideries & Breweries", to: "/category/craftbeverages", icon: "🍺" },
    { label: "Farm Stands", to: "/farm-trails/farm-stands-orchards-and-pick-your-own", icon: "🌾" },
    { label: "Farmers' Markets", to: "/category/markets", icon: "🧺" },
    { label: "Orchards & Pick-Your-Own", to: "/category/food", icon: "🍎" },
  ] },
  { label: "For homesteaders", items: [
    { id: "animals" },
    { id: "farmservices" },
    { id: "feed", icon: "🌽" },
    { id: "health", label: "Rural Health & Wellness" },
    { id: "seeds" },
  ].map(({ id, label, icon }) => {
    const c = getCategory(id);
    return { label: label || c.label, to: `/category/${id}`, icon: icon || c.icon };
  }) },
];

function QuickCategoryRows() {
  return (
    <nav className="qcat" aria-label="Popular categories">
      {QUICK_CATEGORY_ROWS.map((row) => (
        <div key={row.label} className="qcat-row">
          <h2 className="qcat-label">{row.label}</h2>
          <ul className="qcat-grid">
            {row.items.map((item) => (
              <li key={item.label}>
                <Link className="qcat-link" to={item.to}>
                  <span className="qcat-icon" aria-hidden="true">{item.icon}</span>
                  <span>{item.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function HomePage() {
  const directory = useLoaderData();
  const [listings, setListings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get("q") || "";
  const activeCategory = searchParams.get("category") || "all";
  const countyFilter = searchParams.get("county") || "All";
  const townFilter = searchParams.get("town") || "All";
  const agOnly = searchParams.get("ag") === "1";
  const openSubmitForm = useOpenSubmitForm();
  const [showMobileCats, setShowMobileCats] = useState(false);

  function setParam(key, value, defaultValue) {
    const next = new URLSearchParams(searchParams);
    if (!value || value === defaultValue) next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
  }

  function setCounty(value) {
    const next = new URLSearchParams(searchParams);
    if (!value || value === "All") next.delete("county");
    else next.set("county", value);
    next.delete("town");
    setSearchParams(next, { replace: true });
  }

  useEffect(() => { fetchListings(); }, []);

  const resultsRef = useRef(null);
  const isQuickActive = (f) => activeCategory === (f.category || "all") && search === (f.q || "");
  function applyQuickFilter(f) {
    const next = new URLSearchParams(searchParams);
    const wasActive = isQuickActive(f);
    next.delete("q");
    next.delete("category");
    next.delete("ag");
    if (!wasActive) {
      if (f.category) next.set("category", f.category);
      if (f.q) next.set("q", f.q);
    }
    setSearchParams(next, { replace: true });
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function fetchListings() {
    setLoading(true);
    setLoadError(false);
    try {
      // Supabase enforces a server-side db-max-rows cap (1000), so a single
      // .range(0, 9999) is silently clipped. Page through until a short page returns.
      const pageSize = 1000;
      const all = [];
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase.from("listings").select(PUBLIC_LISTING_COLUMNS).eq("status", "published").order("name", { ascending: true }).range(from, from + pageSize - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        all.push(...data);
        if (data.length < pageSize) break;
      }
      setListings(all);
    } catch (err) {
      console.error("DB error:", err);
      setLoadError(true);
    } finally { setLoading(false); }
  }

  function hasAgRegistry(d) {
    const tagList = Array.isArray(d.tags) ? d.tags : [];
    return tagList.some((t) => typeof t === "string" && t.trim().toLowerCase() === "agricultural-registry");
  }

  const allCounties = [...new Set(listings.map((d) => d.county))].filter(Boolean).sort();
  const geoCounties = allCounties.filter((c) => !NON_GEOGRAPHIC_COUNTIES.has(c));
  const otherCounties = ["Statewide", "Online"].filter((c) => allCounties.includes(c));
  const allTowns = [...new Set(listings.filter((d) => countyFilter === "All" || d.county === countyFilter).map((d) => d.town))].filter((t) => t && !NON_PLACE_TOWNS.has(t)).sort();
  // A tile may surface several real DB category values (e.g. "Agencies &
  // Professional Services" -> agency + professional), so match on the active
  // tile's key set rather than assuming the slug equals the DB category value.
  const activeCat = getCategory(activeCategory);
  const activeKeys = activeCat ? categoryKeys(activeCat) : null;
  const searchTerms = search.split(/\s+OR\s+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  const filtered = listings.filter((d) => {
    const matchCat = activeCategory === "all" || (activeKeys ? activeKeys.includes(d.category) : d.category === activeCategory);
    const matchSearch = searchTerms.length === 0 || searchTerms.some((q) => d.name?.toLowerCase().includes(q) || d.description?.toLowerCase().includes(q) || (d.tags || []).some((t) => t.toLowerCase().includes(q)) || d.town?.toLowerCase().includes(q) || d.county?.toLowerCase().includes(q));
    const matchTown = townFilter === "All" || d.town === townFilter;
    const matchCounty = countyFilter === "All" || d.county === countyFilter || (d.tags || []).includes(countyFilter);
    const matchAg = !agOnly || activeCategory !== "craftbeverages" || hasAgRegistry(d);
    return matchCat && matchSearch && matchTown && matchCounty && matchAg;
  });

  // Default "All Resources" order: the farm-and-food categories first, then
  // everything else. Within each group, listings that aren't tied to a place
  // (Regional/Countywide towns, Statewide/Online counties) go after the rest,
  // then most complete first, using description length as the stand-in.
  if (activeCategory === "all") {
    const later = (d) => (PRIORITY_CATEGORIES.has(d.category) ? 0 : 1);
    const placeless = (d) => (NON_PLACE_TOWNS.has(d.town) || NON_GEOGRAPHIC_COUNTIES.has(d.county) ? 1 : 0);
    filtered.sort((a, b) =>
      later(a) - later(b) ||
      placeless(a) - placeless(b) ||
      (b.description || "").length - (a.description || "").length ||
      (a.name || "").localeCompare(b.name || "")
    );
  }

  if (activeCategory === "craftbeverages") {
    filtered.sort((a, b) => {
      const af = a.featured ? 1 : 0;
      const bf = b.featured ? 1 : 0;
      if (af !== bf) return bf - af;
      return (a.name || "").localeCompare(b.name || "");
    });
  }

  // GA4: which category / Working-Farms filter is being viewed (once data is in)
  useEffect(() => {
    if (loading) return;
    trackCategoryView({ category: activeCategory, agOnly, resultCount: filtered.length });
  }, [activeCategory, agOnly, loading]);

  // GA4: directory search (debounced — the term lives in the ?q= param)
  useEffect(() => {
    if (!search) return;
    const t = setTimeout(() => trackSearch(search, filtered.length), 800);
    return () => clearTimeout(t);
  }, [search]);

  // Close the mobile category drawer on Escape.
  useEffect(() => {
    if (!showMobileCats) return;
    const onKey = (e) => { if (e.key === "Escape") setShowMobileCats(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showMobileCats]);

  // Canonicalize single-filter homepage states to their clean landing-page URL,
  // so ?county=Delaware / ?category=markets don't compete as duplicate content
  // with /county/delaware and /category/markets. Multi-filter, search, and
  // town-only states keep the homepage canonical.
  const hasCounty = countyFilter !== "All" && !NON_GEOGRAPHIC_COUNTIES.has(countyFilter);
  const hasMappedCategory = activeCategory !== "all" && !!getCategory(activeCategory);
  let homeCanonical = `${SITE_ORIGIN}/`;
  if (hasCounty && activeCategory === "all") {
    homeCanonical = `${SITE_ORIGIN}/county/${countySlug(countyFilter)}`;
  } else if (hasMappedCategory && countyFilter === "All") {
    homeCanonical = `${SITE_ORIGIN}/category/${activeCategory}`;
  }

  return (
    <div style={{ fontFamily: "'Lora', Georgia, serif", background: "#EFF0E8", minHeight: "100vh", color: "#1A2B3C" }}>
      <PageMeta
        title="Hudson Valley Almanac — a directory of working farms and makers."
        description={HOME_DESCRIPTION}
        canonical={homeCanonical}
      />
      <div className="topbar">{TOPBAR_TEXT}</div>

      <div className="hero">
        <h1 className="masthead-title">Hudson Valley<br /><em>Almanac</em></h1>
        <p className="masthead-sub">{HERO_TAGLINE}</p>
        <MapEntry />
        <div className="search-row">
          <input className="search-input" aria-label="Search resources by name, specialty, town, or county" placeholder="Search farms, towns, or products" value={search} onChange={(e) => setParam("q", e.target.value, "")} />
          <select className="town-select" aria-label="Filter by county" value={countyFilter} onChange={(e) => setCounty(e.target.value)}>
            <option value="All">All Counties</option>
            {geoCounties.map((c) => <option key={c} value={c}>{c}</option>)}
            {otherCounties.length > 0 && <option disabled>──────────</option>}
            {otherCounties.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select className="town-select" aria-label="Filter by town" value={townFilter} onChange={(e) => setParam("town", e.target.value, "All")}>
            <option value="All">All Towns</option>
            {allTowns.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div className="quick-row">
          {QUICK_FILTERS.map((f) => (
            <button key={f.label} type="button" className={"quick-btn" + (isQuickActive(f) ? " active" : "")} aria-pressed={isQuickActive(f)} onClick={() => applyQuickFilter(f)}>
              <span className="quick-btn-icon" aria-hidden="true">{f.icon}</span>{f.label}
            </button>
          ))}
        </div>
        <button className="mobile-category-toggle" onClick={() => setShowMobileCats(true)}>Browse Categories</button>
        <LatestNewsStrip />
        <PlanASaturday />
      </div>

      <QuickCategoryRows />

      <div className="main">
        <div className="sidebar">
          <div className="sidebar-box">
            <div className="sidebar-box-header">Browse by Category</div>
            <div className="sidebar-box-body">
              <div role="button" tabIndex={0} aria-pressed={activeCategory === "all"} className={"sidebar-cat-item " + (activeCategory === "all" ? "active" : "")} onClick={() => setParam("category", "all", "all")} onKeyDown={(e) => handleKeyActivate(e, () => setParam("category", "all", "all"))}>
                <span>All Resources</span><span className="sidebar-count">{listings.length}</span>
              </div>
              {sortCategoriesByLabel(categories).map((c) => {
                const count = listings.filter((d) => categoryKeys(c).includes(d.category) && (c.id !== "craftbeverages" || !agOnly || hasAgRegistry(d))).length;
                return (
                  <div key={c.id} role="button" tabIndex={0} aria-pressed={activeCategory === c.id} className={"sidebar-cat-item " + (activeCategory === c.id ? "active" : "")} onClick={() => setParam("category", c.id, "all")} onKeyDown={(e) => handleKeyActivate(e, () => setParam("category", c.id, "all"))}>
                    <span>{c.icon} {c.label}</span><span className="sidebar-count">{count}</span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="sidebar-box">
            <div className="sidebar-box-header">Are You Listed?</div>
            <div className="sidebar-box-body">
              <p style={{ fontSize: 13, lineHeight: 1.6, color: "#1A2B3C", marginBottom: 14, fontStyle: "italic" }}>Local homestead-related businesses can request a free basic listing.</p>
              <button className="btn-primary" style={{ width: "100%" }} onClick={openSubmitForm}>Request a Listing</button>
            </div>
          </div>
        </div>

        <div>
          <div className="listings-header" ref={resultsRef}>
            <div className="listings-title">{activeCategory === "all" ? "All Resources" : (categories.find((c) => c.id === activeCategory) || {}).label}</div>
            <div className="result-count">{filtered.length} {filtered.length === 1 ? "resource" : "resources"}</div>
          </div>

          {activeCategory === "craftbeverages" && (
            <div className="filter-pill-row">
              <button
                type="button"
                className={"filter-pill " + (agOnly ? "active" : "")}
                aria-pressed={agOnly}
                onClick={() => setParam("ag", agOnly ? null : "1", null)}
              >
                Working Farms Only
              </button>
            </div>
          )}

          {loading ? (
            <div className="loading"><div className="spinner" /><div className="loading-text">Loading resources</div></div>
          ) : loadError ? (
            <div className="no-results">
              We couldn't load the directory just now. Please check your connection and{" "}
              <button type="button" onClick={fetchListings} style={{ background: "none", border: "none", color: "#C4862D", textDecoration: "underline", cursor: "pointer", font: "inherit" }}>try again</button>.
            </div>
          ) : filtered.length === 0 ? (
            <div className="no-results">Nothing found. Try a different search or category.</div>
          ) : (
            <PaginatedResultsGrid listings={filtered} resetKey={`${activeCategory}|${search}|${countyFilter}|${townFilter}|${agOnly}`} />
          )}
        </div>
      </div>

      {showMobileCats && (
        <div className="mobile-drawer-overlay" onClick={() => setShowMobileCats(false)}>
          <div className="mobile-drawer" role="dialog" aria-modal="true" aria-label="Browse by category" onClick={(e) => e.stopPropagation()}>
            <div className="mobile-drawer-header">
              <span>Browse by Category</span>
              <button className="mobile-drawer-close" aria-label="Close" onClick={() => setShowMobileCats(false)}>X</button>
            </div>
            <div className="mobile-drawer-body">
              <div role="button" tabIndex={0} aria-pressed={activeCategory === "all"} className={"sidebar-cat-item " + (activeCategory === "all" ? "active" : "")} onClick={() => { setParam("category", "all", "all"); setShowMobileCats(false); }} onKeyDown={(e) => handleKeyActivate(e, () => { setParam("category", "all", "all"); setShowMobileCats(false); })}>
                <span>All Resources</span><span className="sidebar-count">{listings.length}</span>
              </div>
              {sortCategoriesByLabel(categories).map((c) => {
                const count = listings.filter((d) => categoryKeys(c).includes(d.category) && (c.id !== "craftbeverages" || !agOnly || hasAgRegistry(d))).length;
                return (
                  <div key={c.id} role="button" tabIndex={0} aria-pressed={activeCategory === c.id} className={"sidebar-cat-item " + (activeCategory === c.id ? "active" : "")} onClick={() => { setParam("category", c.id, "all"); setShowMobileCats(false); }} onKeyDown={(e) => handleKeyActivate(e, () => { setParam("category", c.id, "all"); setShowMobileCats(false); })}>
                    <span>{c.icon} {c.label}</span><span className="sidebar-count">{count}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <DirectoryLinks data={directory} />

      <div style={{backgroundColor:"#EFF0E8",borderTop:"2px solid #D4D8C8",padding:"48px 24px",textAlign:"center",marginTop:"48px"}}>
        <div style={{maxWidth:"560px",margin:"0 auto"}}>
          <h2 style={{fontSize:"1.8rem",color:"#1A2B3C",marginBottom:"12px",fontFamily:"'Libre Baskerville',serif"}}>Get Listed on Hudson Valley Almanac</h2>
          <p style={{color:"#4A6472",fontSize:"1rem",marginBottom:"24px"}}>Are you a local farm, maker, or service provider in the Hudson Valley? Listings are completely free. Submit your business, and most listings appear by the next morning.</p>
          <button type="button" onClick={openSubmitForm} style={{display:"inline-block",backgroundColor:"#1C3A5E",color:"#EFF0E8",padding:"14px 32px",border:"none",borderRadius:"8px",cursor:"pointer",fontFamily:"inherit",fontWeight:"600",fontSize:"1rem",marginBottom:"12px"}}>Submit Your Business</button>
          <p style={{color:"#8AA0AE",fontSize:"0.85rem",marginTop:"8px"}}>Already listed? Email us to update your info or report an error.</p>
        </div>
      </div>

      <Footer />
    </div>
  );
}

// Email capture for the owned audience. Rendered statically (so it lands in the
// prerendered HTML and adds to page content) with the submit handler hydrated on
// the client — the form markup is identical on server and client, so there's no
// hydration mismatch. Inserts into the existing public.hva_signups table
// (anon INSERT-only RLS; no service key, no client read). `source` records where
// it rendered (home, county:<slug>, footer); `county` is optional context.
function NewsletterSignup({ source = "footer", county = null, variant = "inline" }) {
  const [email, setEmail] = useState("");
  const [hp, setHp] = useState(""); // honeypot — see .newsletter-hp
  const [status, setStatus] = useState("idle"); // idle | submitting | success | error
  const [errorMsg, setErrorMsg] = useState("");
  // Inline message under the field when the address fails validateEmail, and
  // an optional "Did you mean …?" fix (shown on blur; never blocks a submit).
  const [fieldError, setFieldError] = useState(false);
  const [suggestion, setSuggestion] = useState(null);
  const inputRef = useRef(null);
  const fieldId = useId();

  function handleEmailChange(e) {
    setEmail(e.target.value);
    setFieldError(false);
    setSuggestion(null);
  }

  function applySuggestion() {
    setEmail(suggestion);
    setSuggestion(null);
    setFieldError(false);
    inputRef.current?.focus();
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (status === "submitting" || status === "success") return;
    // Honeypot tripped: silently show success and skip the insert.
    if (hp.trim()) { setStatus("success"); return; }
    // Trimmed + lowercased, and checked before anything goes to the database
    // (the table's CHECK and RLS still enforce their own rules server-side).
    const { valid, email: addr } = validateEmail(email);
    if (!valid) {
      setFieldError(true);
      setSuggestion(null);
      if (status === "error") setStatus("idle");
      inputRef.current?.focus();
      return;
    }
    setSuggestion(null);
    setStatus("submitting");
    setErrorMsg("");
    try {
      const row = { email: addr, source };
      if (county) row.county = county;
      const { error } = await supabase.from("hva_signups").insert([row]);
      if (error) throw error;
      setStatus("success");
      trackNewsletterSignup(source);
    } catch (err) {
      console.error("Newsletter signup failed:", err);
      setStatus("error");
      setErrorMsg("Something went wrong. Please try again.");
    }
  }

  const wrapClass = variant === "footer" ? "newsletter-footer" : "newsletter-inline";
  return (
    <section className={wrapClass} aria-label="Newsletter signup">
      <h2 className="newsletter-title">The Almanac, in your inbox.</h2>
      <p className="newsletter-sub">Occasional notes on new farms, seasonal finds, and farm trails across the valley. No spam.</p>
      {status === "success" ? (
        <p className="newsletter-success" role="status">Thank you — you're on the list.</p>
      ) : (
        <form className="newsletter-form" onSubmit={handleSubmit} noValidate>
          <label className="newsletter-hp" aria-hidden="true">
            Leave this field empty
            <input tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} />
          </label>
          <div className="newsletter-field">
            <input
              ref={inputRef}
              className="newsletter-input"
              type="email"
              required
              aria-label="Email address"
              aria-invalid={fieldError || undefined}
              aria-describedby={fieldError ? `${fieldId}-error` : undefined}
              placeholder="you@example.com"
              value={email}
              onChange={handleEmailChange}
              onBlur={() => setSuggestion(suggestEmailFix(email))}
            />
            {fieldError ? (
              <p id={`${fieldId}-error`} className="newsletter-field-error" role="alert">
                That email address doesn't look right. Please check it and try again.
              </p>
            ) : null}
            {suggestion && !fieldError ? (
              <p className="newsletter-suggest">
                Did you mean{" "}
                <button type="button" className="link-button newsletter-suggest-btn" onClick={applySuggestion}>{suggestion}</button>?
              </p>
            ) : null}
          </div>
          <button className="newsletter-btn" type="submit" disabled={status === "submitting"}>
            {status === "submitting" ? "Joining…" : "Subscribe"}
          </button>
        </form>
      )}
      {status === "error" ? <p className="newsletter-error" role="alert">{errorMsg}</p> : null}
      {status !== "success" ? (
        <p className="newsletter-consent">By subscribing, you agree to get occasional emails from the Hudson Valley Almanac. You can unsubscribe at any time.</p>
      ) : null}
    </section>
  );
}

// The free 1863 "Rambles from the Catskill Mountain House" guidebook, hosted on
// Gumroad. Featured on the fire-towers page and the Catskills county pages below.
// (Points at Gumroad, not meanderny.com — no dependency on the MeanderNY work.)
const RAMBLES_BOOK_URL =
  "https://devlinfoster.gumroad.com/l/rambles-1863?utm_source=hva&utm_medium=cross&utm_campaign=1863-book";
// County slugs where the book is surfaced. Edit this set to add/remove counties.
const RAMBLES_BOOK_COUNTIES = new Set(["greene", "ulster"]);

// Counties covered by both this site and the Mohawk Valley Almanac.
const MVA_SHARED_COUNTIES = new Set(["fulton", "montgomery", "schoharie", "otsego", "schenectady"]);

function MohawkValleyCard({ county, slug }) {
  return (
    <div className="landing-crosslinks">
      <div className="landing-crosslinks-label">Also covering {county} County</div>
      <p style={{ margin: "4px 0 0", lineHeight: 1.5 }}>
        Our sister site, the <a href={`https://www.mohawkvalleyalmanac.com/?county=${encodeURIComponent(county)}`} target="_blank" rel="noreferrer">Mohawk Valley Almanac</a>, lists more
        farms and producers in {county} County and the rest of the Mohawk Valley.
      </p>
    </div>
  );
}

function RamblesBookCard() {
  return (
    <aside className="rambles-card" aria-label="Free 1863 Catskills guidebook">
      <div className="rambles-card-body">
        <div className="rambles-eyebrow">Free · Restored Local History</div>
        <div className="rambles-title">A Guide to Rambles from the Catskill Mountain House (1863)</div>
        <p className="rambles-desc">A restored 1863 guidebook to the walks, waterfalls, and lookouts around the old Catskill Mountain House — a free piece of Hudson Valley history, yours to read.</p>
      </div>
      <a
        className="rambles-cta"
        href={RAMBLES_BOOK_URL}
        target="_blank"
        rel="noreferrer"
        onClick={() => trackMeanderNYClick("1863-book")}
      >
        Get the free book ↗
      </a>
    </aside>
  );
}

// The paid Catskills Fire Tower Challenge completion guide, sold at Barnes &
// Noble (the same page the /books button uses, with this card's own UTM tags).
// Sits directly under the free 1863 book on /fire-towers (free offer first, paid
// second) and reuses the same .rambles-* card styling so the two read as a pair.
// Unlike the free book this is fire-towers-only — it is deliberately NOT added to
// RAMBLES_BOOK_COUNTIES or any county page.
const FIRE_TOWER_GUIDE_URL =
  "https://www.barnesandnoble.com/w/fire-towers-of-the-catskills-hudson-valley-devlin-foster/1151609377?ean=9798179047636&utm_source=hva&utm_medium=cross&utm_campaign=fire-tower-guide";

function FireTowerGuideCard() {
  return (
    <aside className="rambles-card" aria-label="Paid Catskills Fire Tower Challenge completion guide">
      <div className="rambles-card-body">
        <div className="rambles-eyebrow">Paid · Completion Guide</div>
        <div className="rambles-title">The Catskills Fire Tower Challenge — A Completion Guide</div>
        <p className="rambles-desc">Everything you need to climb all eight towers and earn the patch: real round-trip times, a drive-and-cluster itinerary planner, honest trail beta, an offline map pack, and a printable log.</p>
      </div>
      <a
        className="rambles-cta"
        href={FIRE_TOWER_GUIDE_URL}
        target="_blank"
        rel="noreferrer"
        onClick={() => trackMeanderNYClick("fire-tower-guide")}
      >
        Get the guide ↗
      </a>
    </aside>
  );
}

// Single source of truth for the Buy Me a Coffee hosted page. Used as the
// SupportButton default href (About page) and the TopNav support CTA, so the
// URL lives in exactly one place.
const BMC_SUPPORT_URL = "https://buymeacoffee.com/hudsonvalleyalmanac";

// Reusable "Support the Almanac" button. SPA-safe by design: a plain anchor to
// the Buy Me a Coffee hosted page — NOT the BMC floating-widget script, which
// injects its own DOM and misbehaves on route changes in this SPA. Styling lives
// in src/styles.css (.hva-support*) and inherits the site accent via the :root
// tokens, so hover/focus/reduced-motion are pure CSS like every other button.
function SupportButton({
  href = BMC_SUPPORT_URL,
  label = "Support the Almanac",
  variant = "solid", // "solid" | "ghost"
}) {
  return (
    <a
      className={"hva-support hva-support--" + (variant === "ghost" ? "ghost" : "solid")}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
    >
      {/* a sprig, not a coffee cup — keeps it in the Valley's world */}
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 21v-8" />
        <path d="M12 13c0-6 4-10 9-11-1 6-4 11-9 11Z" />
        <path d="M12 13C12 8 8 5 3 4c1 6 4 9 9 9Z" />
      </svg>
      <span>{label}</span>
    </a>
  );
}

const footerLinkStyle = {color:"#A8B8C4",textDecoration:"none",fontSize:"0.9rem"};

export function Footer() {
  const openSubmitForm = useOpenSubmitForm();
  return (
    <footer style={{backgroundColor:"#0F2640",color:"#A8B8C4",padding:"40px 24px",textAlign:"center"}}>
      <div style={{maxWidth:"800px",margin:"0 auto"}}>
        <NewsletterSignup variant="footer" source="footer" />
        <h3 style={{color:"#EFF0E8",fontSize:"1.4rem",marginBottom:"6px",fontFamily:"'Libre Baskerville',serif"}}>Hudson Valley Almanac</h3>
        <p style={{fontSize:"0.85rem",color:"#7A92A4",marginBottom:"24px"}}>The Hudson Valley's directory of farms, makers, markets & stewards.</p>
        <div style={{display:"flex",justifyContent:"center",gap:"24px",flexWrap:"wrap",marginBottom:"24px"}}>
          {NAV_LINKS.map((item) => (
            <Fragment key={item.label}>
              {item.submit ? (
                <button type="button" className="link-button" onClick={openSubmitForm} style={footerLinkStyle}>{item.label}</button>
              ) : item.href ? (
                <a href={item.href} style={footerLinkStyle}>{item.label}</a>
              ) : (
                <Link to={item.to} style={footerLinkStyle}>{item.label}</Link>
              )}
              {item.label === "Contact Us" && (
                <a href={FACEBOOK_URL} target="_blank" rel="noopener" style={footerLinkStyle}>Facebook</a>
              )}
            </Fragment>
          ))}
          <a href={`mailto:${CONTACT_EMAIL}?subject=Report an Error - Hudson Valley Almanac`} style={footerLinkStyle}>Report an Error</a>
          <a href="https://www.meanderny.com/" target="_blank" rel="noopener noreferrer" style={footerLinkStyle}>Field guides: MeanderNY</a>
        </div>
        <p style={{fontSize:"0.78rem",color:"#5C7A8A",marginBottom:"24px",lineHeight:"1.6"}}>{FOOTER_COUNTIES}</p>
        <div style={{borderTop:"1px solid #1C3A5E",paddingTop:"20px"}}>
          <p style={{fontSize:"0.78rem",color:"#5C7A8A",margin:0}}>Copyright {new Date().getFullYear()} Hudson Valley Almanac. Built with care in the Hudson Valley of New York State.</p>
        </div>
      </div>
    </footer>
  );
}

// The header's links, in display order; the desktop bar and the Menu panel
// (below 1200px) both render this one list. Entries take the same shapes as
// NAV_LINKS (`to` / `href` / `submit`) plus an optional extra `className`.
// Report an Error is the same mailto as the footer's; Buy Me a Coffee is
// BMC_SUPPORT_URL, the page the About SupportButton points at. The guide and
// book pages are linked here through the Guides & Books entry (GUIDE_LINKS and
// BOOK_LINKS_NAV): a link to /guides plus a dropdown on desktop, a heading with
// its links inline in the Menu panel. The footer links them too.
const HEADER_LINKS = [
  { label: "Home", to: "/", end: true },
  { label: "Map", to: "/map" },
  { label: "Saved", to: "/saved", savedBadge: true },
  { label: "Trip", to: "/trip", tripBadge: true },
  { label: "Guides & Books", guides: true },
  { label: "About", to: "/about" },
  { label: "News", to: "/news" },
  { label: "Contact Us", href: `mailto:${CONTACT_EMAIL}` },
  { label: "Submit a Listing", submit: true },
  { label: "Report an Error", href: `mailto:${CONTACT_EMAIL}?subject=Report an Error - Hudson Valley Almanac`, className: "topnav-secondary" },
  { label: "Buy Me a Coffee", href: BMC_SUPPORT_URL, external: true, className: "topnav-support", ariaLabel: "Support the Almanac on Buy Me a Coffee" },
];

// The free guides: the Guides & Books dropdown's first group and the cards on
// /guides. Every trail guide page lives under /farm-trails/:slug, so any path
// under these counts as a Guides & Books page.
const GUIDE_LINKS = [
  { label: "Farm Trails", to: "/farm-trails", blurb: "Self-guided day trips through the Valley's best farm country, one good Saturday at a time." },
  { label: "Beverage Trails", to: "/beverage-trails", blurb: "Cideries, breweries, distilleries, and wineries, region-wide and county by county." },
  { label: "Explore by Theme", to: "/explore-by-theme", blurb: "Maple, makers, heritage breeds, fairs, the outdoors, and more, sorted by theme." },
  { label: "Fire Towers", to: "/fire-towers", blurb: "Standing, climbable fire towers across the Hudson Valley and the Catskill highlands." },
  { label: "Fall Harvest", to: "/fall-harvest", blurb: "Apple picking, pumpkins, cider, and hayrides across the Hudson Valley, one good Saturday at a time." },
  { label: "Put Your Farm on the Map", to: "/put-your-farm-on-the-map", blurb: "A day-by-day planner to get your farm stand, homegrown products and small food business found." },
];
// The dropdown's second group. /freezer-full (a book's companion farm list)
// isn't in the menu but counts as a Books page for the active state.
const BOOK_LINKS_NAV = [{ label: "Books", to: "/books" }];
const GUIDES_AND_BOOKS_PATHS = ["/guides", "/freezer-full", ...GUIDE_LINKS.map((g) => g.to), ...BOOK_LINKS_NAV.map((b) => b.to)];
const isGuidePath = (pathname) => GUIDES_AND_BOOKS_PATHS.some((to) => pathname === to || pathname.startsWith(to + "/"));

// The header's Guides & Books entry. Desktop: the label links to /guides and a
// caret disclosure button (aria-expanded) beside it opens a panel with two
// groups, Free Guides (GUIDE_LINKS) and Books (BOOK_LINKS_NAV); Enter/Space
// toggle it, ArrowDown/ArrowUp open it on the first/last link and move between
// links, Home/End jump, Escape closes it and returns focus to the button, and
// clicking outside, tabbing away or navigating closes it. In the Menu panel
// (below 1200px) CSS hides the caret and shows the label as a heading with
// both groups inline, always visible.
function GuidesMenu() {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const panelId = useId();
  const guidesId = useId();
  const booksId = useId();
  const active = isGuidePath(location.pathname);
  const links = () => [...(rootRef.current?.querySelectorAll(".topnav-guides-panel a") || [])];
  const focusLink = (i) => { const all = links(); if (all.length) all[(i + all.length) % all.length].focus(); };

  useEffect(() => { setOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  function onButtonKey(e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      const last = e.key === "ArrowUp";
      requestAnimationFrame(() => focusLink(last ? -1 : 0));
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
    }
  }
  function onPanelKey(e) {
    const all = links();
    const i = all.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); focusLink(i + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusLink(i - 1); }
    else if (e.key === "Home") { e.preventDefault(); focusLink(0); }
    else if (e.key === "End") { e.preventDefault(); focusLink(-1); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); buttonRef.current?.focus(); }
  }
  // Tabbing out of the button and panel closes it.
  function onBlur(e) {
    if (open && !rootRef.current?.contains(e.relatedTarget)) setOpen(false);
  }

  return (
    <div className={"topnav-guides" + (open ? " open" : "") + (active ? " active" : "")} ref={rootRef} onBlur={onBlur}>
      <NavLink
        to="/guides"
        end
        className={() => "topnav-link topnav-guides-label" + (active ? " active" : "")}
      >
        Guides &amp; Books
      </NavLink>
      <button
        ref={buttonRef}
        type="button"
        className={"topnav-link topnav-guides-toggle" + (active ? " active" : "")}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="Guides & Books menu"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onButtonKey}
      >
        <span className="topnav-guides-caret" aria-hidden="true">▾</span>
      </button>
      <div className="topnav-guides-panel" id={panelId} onKeyDown={onPanelKey}>
        <div className="topnav-guides-group-label" id={guidesId}>Free Guides</div>
        <ul className="topnav-guides-group" aria-labelledby={guidesId}>
          {GUIDE_LINKS.map((g) => (
            <li key={g.to}>
              <NavLink to={g.to} className="topnav-guides-link" onClick={() => setOpen(false)}>
                {g.label}<span className="topnav-free-tag">Free</span>
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="topnav-guides-group-label topnav-guides-group-label-books" id={booksId}>Books</div>
        <ul className="topnav-guides-group" aria-labelledby={booksId}>
          {BOOK_LINKS_NAV.map((b) => (
            <li key={b.to}>
              <NavLink to={b.to} className="topnav-guides-link" onClick={() => setOpen(false)}>{b.label}</NavLink>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// The header's Saved link, with a count badge once anything is saved on this
// device (the prerender, which can't see the device, shows no badge).
function SavedNavLink({ className }) {
  const count = useSavedIds().length;
  return (
    <NavLink to="/saved" className={className} aria-label={count ? `Saved places (${count})` : "Saved places"}>
      Saved{count > 0 && <span className="saved-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span>}
    </NavLink>
  );
}

// The header's Trip link, with a badge counting the stops in the current trip
// on this device (none in the prerender).
function TripNavLink({ className }) {
  const count = currentTrip(useTrips().state)?.stops.length || 0;
  return (
    <NavLink to="/trip" className={className} aria-label={count ? `Trip (${count} ${count === 1 ? "stop" : "stops"})` : "Trip"}>
      Trip{count > 0 && <span className="saved-badge" aria-hidden="true">{count}</span>}
    </NavLink>
  );
}

// Primary navigation bar. Styled in the site's nav language (.topnav — navy bar
// + gold rule, DM Mono uppercase links) rather than the footer, so it reads as distinct chrome. Styling lives in src/styles.css so
// hover/active/focus states work. The links come from HEADER_LINKS; internal
// routes use NavLink for the active state. Below the desktop breakpoint the
// links fold behind a Menu toggle.
function TopNav() {
  const openSubmitForm = useOpenSubmitForm();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  // Close the menu after navigating.
  useEffect(() => { setMenuOpen(false); }, [location.pathname]);
  return (
    <nav className="topnav" aria-label="Primary">
      <div className="topnav-inner">
        {/* Below 1200px: the Menu toggle, with Map kept visible beside it. */}
        <div className="topnav-bar">
          <button
            type="button"
            className="topnav-link topnav-toggle"
            aria-expanded={menuOpen}
            aria-controls="topnav-links"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? "Close ✕" : "Menu ☰"}
          </button>
          <NavLink to="/map" className="topnav-link topnav-map">Map</NavLink>
          <SavedNavLink className="topnav-link topnav-map" />
          <TripNavLink className="topnav-link topnav-map" />
        </div>
        <div id="topnav-links" className={"topnav-links" + (menuOpen ? " open" : "")}>
          {HEADER_LINKS.map((item) => {
            const className = "topnav-link" + (item.className ? " " + item.className : "");
            if (item.guides) return <GuidesMenu key={item.label} />;
            return item.submit ? (
              <button key={item.label} type="button" className={"link-button " + className} onClick={() => { setMenuOpen(false); openSubmitForm(); }}>{item.label}</button>
            ) : item.href ? (
              <a key={item.label} href={item.href} className={className} aria-label={item.ariaLabel} {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{item.label}</a>
            ) : (
              item.savedBadge ? <SavedNavLink key={item.label} className={className} /> :
              item.tripBadge ? <TripNavLink key={item.label} className={className} /> :
              <NavLink key={item.label} to={item.to} end={item.end} className={className}>{item.label}</NavLink>
            );
          })}
        </div>
      </div>
    </nav>
  );
}

// One card for a single fire tower. The fire_towers data is intentionally
// uneven, so every optional field degrades gracefully: a missing value is
// omitted entirely rather than rendered as an empty/"null" stat. numeric
// columns (elevation_ft, round_trip_mi, latitude, longitude) arrive from
// PostgREST as strings, so they're coerced with Number() before display.
function TowerCard({ tower, nameTag = "h3" }) {
  const NameTag = nameTag;
  const elevation = tower.elevation_ft == null ? null : Number(tower.elevation_ft);
  const roundTrip = tower.round_trip_mi == null ? null : Number(tower.round_trip_mi);
  const showElevation = elevation != null && Number.isFinite(elevation);
  const showRoundTrip = roundTrip != null && Number.isFinite(roundTrip);
  // A directions link is only meaningful with real coordinates; when either is
  // missing (intentionally absent) we lean on the trailhead text instead.
  const hasCoords = tower.latitude != null && tower.longitude != null;
  const directionsUrl = hasCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${tower.latitude},${tower.longitude}`
    : null;
  const mapLabel = tower.dec_map_label || "Trail map";

  const place = [tower.town, tower.county ? `${tower.county} County` : null].filter(Boolean).join(", ");
  const subMeta = [tower.mountain, place].filter(Boolean).join(" · ");

  return (
    <article className="ft-card">
      <NameTag className="ft-card-name">{tower.name}</NameTag>
      {subMeta && <div className="ft-card-meta">{subMeta}</div>}

      {(showElevation || showRoundTrip) && (
        <div className="ft-stats">
          {showElevation && (
            <div>
              <span className="ft-stat-label">Elevation</span>
              <span className="ft-stat-value">{elevation.toLocaleString()} ft</span>
            </div>
          )}
          {showRoundTrip && (
            <div>
              <span className="ft-stat-label">Round trip</span>
              <span className="ft-stat-value">{roundTrip} mi</span>
            </div>
          )}
        </div>
      )}

      {tower.difficulty && (
        <div className="ft-field">
          <div className="ft-field-label">Difficulty</div>
          <p className="ft-field-text">{tower.difficulty}</p>
        </div>
      )}

      {tower.trailhead && (
        <div className="ft-field">
          <div className="ft-field-label">Trailhead</div>
          <p className="ft-field-text">{tower.trailhead}</p>
        </div>
      )}

      {(directionsUrl || tower.dec_map_pdf_url) && (
        <div className="ft-links">
          {directionsUrl && (
            <a className="ft-link" href={directionsUrl} target="_blank" rel="noreferrer">
              Get directions <span aria-hidden="true">↗</span>
            </a>
          )}
          {tower.dec_map_pdf_url && (
            <a className="ft-link" href={tower.dec_map_pdf_url} target="_blank" rel="noreferrer">
              {mapLabel} <span aria-hidden="true">↗</span>
            </a>
          )}
        </div>
      )}

      {tower.access_notes && (
        <details className="ft-details">
          <summary>Access notes</summary>
          <p>{tower.access_notes}</p>
        </details>
      )}
    </article>
  );
}

// Spell a small count as a word so prose reads as prose ("eight"), not "8".
// Falls back to the numeral above the range — the fire-tower counts are far
// below it, and a bare numeral is a graceful degradation rather than a break.
const NUMBER_WORDS = [
  "zero", "one", "two", "three", "four", "five", "six",
  "seven", "eight", "nine", "ten", "eleven", "twelve",
];
function numberWord(n) {
  return NUMBER_WORDS[n] ?? String(n);
}

function FireTowersPage() {
  const [towers, setTowers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => { fetchTowers(); }, []);

  // Editorial page marker, separable from the generic page_view so the fire-tower
  // guide's pull can be measured on its own.
  useEffect(() => { trackEvent("fire_towers_view"); }, []);

  async function fetchTowers() {
    setLoading(true);
    setLoadError(false);
    try {
      // One query for every published tower; the page splits challenge vs. bonus
      // in JS so both grids share a single fetch. Ordered county-then-name so the
      // bonus section's county groups come out grouped and alphabetical. The
      // unpublished Sterling row is excluded by published = true. (16 rows total,
      // well under PostgREST's 1000-row cap, so no pagination loop needed here.)
      const { data, error } = await supabase
        .from("fire_towers")
        .select("*")
        .eq("published", true)
        .order("county", { ascending: true })
        .order("name", { ascending: true });
      if (error) throw error;
      setTowers(data || []);
    } catch (err) {
      console.error("Fire tower DB error:", err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  const challenge = towers.filter((t) => t.on_challenge);
  const bonus = towers.filter((t) => !t.on_challenge);

  // Group bonus towers by county, preserving the county-then-name order the
  // query already returned them in.
  const bonusByCounty = [];
  for (const t of bonus) {
    let group = bonusByCounty.find((g) => g.county === t.county);
    if (!group) {
      group = { county: t.county, towers: [] };
      bonusByCounty.push(group);
    }
    group.towers.push(t);
  }

  return (
    <div className="listing-page-wrap">
      <PageMeta
        title="Hudson Valley Fire Towers — Hudson Valley Almanac"
        description="Standing, climbable fire towers across the Hudson Valley and the Catskill highlands, including the Catskills Fire Tower Challenge."
        canonical={`${SITE_ORIGIN}/fire-towers`}
      />
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/guides" className="back-link">← Back to Guides &amp; Books</Link>
      </div>
      <div className="ft-article">
        <header className="ft-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac · Field Notes</div>
          <h1 className="ft-title">Hudson Valley Fire Towers</h1>
          <p className="ft-sub">Standing, climbable fire towers across the Hudson Valley and the Catskill highlands.</p>
        </header>

        <RamblesBookCard />
        <FireTowerGuideCard />

        {loading ? (
          <div className="loading"><div className="spinner" /><div className="loading-text">Loading fire towers</div></div>
        ) : loadError ? (
          <div className="no-results">
            We couldn't load the fire towers just now. Please check your connection and{" "}
            <button type="button" onClick={fetchTowers} style={{ background: "none", border: "none", color: "#C4862D", textDecoration: "underline", cursor: "pointer", font: "inherit" }}>try again</button>.
          </div>
        ) : (
          <>
            {challenge.length > 0 && (
              <section className="ft-section" aria-labelledby="ft-challenge-heading">
                <h2 id="ft-challenge-heading" className="ft-section-title">Catskills Fire Tower Challenge</h2>
                <p className="ft-section-intro">New York's fire towers once watched for smoke across the wilderness. Today they're restored lookouts with some of the best views in the state — and the Catskills Fire Tower Challenge strings the region's together into one rewarding quest. Climb them, sign the registers, and earn your patch.</p>
                <div className="ft-grid">
                  {challenge.map((t) => <TowerCard key={t.id} tower={t} nameTag="h3" />)}
                </div>
              </section>
            )}

            {bonus.length > 0 && (
              <section className="ft-section" aria-labelledby="ft-bonus-heading">
                <h2 id="ft-bonus-heading" className="ft-section-title">Off-Challenge Bonus Fire Towers</h2>
                {/* The count is derived from the challenge towers actually
                    rendered above, never hardcoded: this line read "famous
                    five" long after DEC expanded the challenge to eight for
                    2026, contradicting the grid directly above it. This section
                    only renders once the fetch resolves, so challenge.length is
                    always the real number by the time anyone reads this. */}
                <p className="ft-section-intro">The Catskills Fire Tower Challenge has its famous {numberWord(challenge.length)}, but the Hudson Valley has other standing, climbable fire towers worth the trip.</p>
                {bonusByCounty.map((g) => (
                  <div key={g.county} className="ft-county-group">
                    <h3 className="ft-county">{g.county} County</h3>
                    <div className="ft-grid">
                      {g.towers.map((t) => <TowerCard key={t.id} tower={t} nameTag="h4" />)}
                    </div>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
      <Footer />
    </div>
  );
}

// Companion page for the book "Freezer Full" (Hudson Valley edition). The book
// sends readers here for the current farm list; data lives in
// src/data/freezer-full.js.
function FreezerFullPage() {
  return (
    <div className="listing-page-wrap">
      <PageMeta
        title="Freezer Full: Farm List — Hudson Valley Almanac"
        description="The up-to-date list of Hudson Valley, Catskills, and Capital Region farms that sell beef, pork, lamb, and poultry direct, from the book Freezer Full."
        canonical={`${SITE_ORIGIN}/freezer-full`}
      />
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/guides" className="back-link">← Back to Guides &amp; Books</Link>
      </div>
      <FreezerFullContent siteName="Hudson Valley Almanac" bookTitle="Freezer Full" buyUrl="https://www.barnesandnoble.com/w/freezer-full-devlin-foster/1151584598?ean=9798179045335&utm_source=hva&utm_medium=companion" />
      <Footer />
    </div>
  );
}

// ── Books ──────────────────────────────────────────────────────────────────
// Books by the Almanac's editor. Data comes from the books table (see
// src/data/books.js); the store links come from src/data/book-links.js. Kept
// deliberately low-key: no prices or carts, just one "where to get it" button,
// and the page is linked from the footer and the About page rather than the top
// navigation.
function bookMainLink(book) {
  const own = BOOK_LINKS[book.slug];
  if (own) return own;
  const first = Array.isArray(book.links) ? book.links[0] : null;
  if (!first?.url) return null;
  const isBN = /barnesandnoble\.com/.test(first.url);
  const url = isBN && !/utm_source=/.test(first.url)
    ? first.url + (first.url.includes("?") ? "&" : "?") + "utm_source=hva&utm_medium=books"
    : first.url;
  const label = isBN ? "Buy at Barnes & Noble" : /gumroad\.com/.test(first.url) ? (book.status === "free" ? "Read free on Gumroad" : "Buy on Gumroad") : first.label;
  return { url, label };
}

// Every cover sits in the same portrait frame (5:8, the shape of the cover
// files). A cover file that is wider than it is tall is shown whole over a
// blurred copy of itself instead of being cropped to a sliver.
function BookCover({ book, className = "book-cover" }) {
  const imgRef = useRef(null);
  const [wide, setWide] = useState(false);
  const check = () => {
    const img = imgRef.current;
    if (img && img.naturalWidth && img.naturalWidth > img.naturalHeight) setWide(true);
  };
  useEffect(() => { if (imgRef.current?.complete) check(); }, []);
  if (!book.cover) {
    return <div className={`${className} book-cover-blank`} aria-hidden="true"><span>{book.title}</span></div>;
  }
  const src = `/book-covers/${book.cover}`;
  return (
    <div className={`${className}${wide ? " is-wide" : ""}`} style={wide ? { "--cover": `url("${src}")` } : undefined}>
      <img ref={imgRef} src={src} alt={`Cover of ${book.title}`} loading="lazy" width="400" height="640" onLoad={check} />
    </div>
  );
}

function BookLinks({ book }) {
  const main = book.status === "coming_soon" ? null : bookMainLink(book);
  const companion = book.companion_url;
  const notify = book.status === "coming_soon" && !companion;
  if (!main && !companion && !notify) return null;
  return (
    <div className="book-links">
      {main ? (
        <a className="book-btn" href={main.url} target="_blank" rel="noreferrer" onClick={() => trackMeanderNYClick(`book:${book.slug}`)}>
          {main.label} <span aria-hidden="true">↗</span>
        </a>
      ) : null}
      <div className="book-links-secondary">
      {companion ? (
        companion.startsWith("http") ? (
          <a className="book-secondary" href={companion} target="_blank" rel="noreferrer">Companion page ↗</a>
        ) : (
          <Link className="book-secondary" to={companion}>Companion page</Link>
        )
      ) : null}
      {notify ? (
        <a className="book-secondary" href="#books-notify" onClick={scrollToBookSignup}>Get notified</a>
      ) : null}
      </div>
    </div>
  );
}

// "Get notified" goes to the email signup at the top of the footer, and puts
// the cursor in its email field.
function scrollToBookSignup(e) {
  const input = document.querySelector("#books-notify + footer .newsletter-input");
  if (!input) return;
  e.preventDefault();
  input.scrollIntoView({ behavior: "smooth", block: "center" });
  input.focus({ preventScroll: true });
}

function BooksPage() {
  const regional = BOOKS.filter((b) => b.section === "regional");
  const out = regional.filter((b) => b.status !== "coming_soon");
  const soon = regional.filter((b) => b.status === "coming_soon");
  const more = BOOKS.filter((b) => b.section === "more");
  const groups = [...new Set(more.map((b) => b.group_label || "More"))];
  const canonical = `${SITE_ORIGIN}/books`;
  const card = (b) => (
    <article key={b.slug} id={b.slug} className="book-card">
      <BookCover book={b} />
      <div className="book-body">
        {b.status === "free" ? <div className="book-badge">Free</div> : null}
        <h2 className="book-title">{b.title}</h2>
        {b.subtitle ? <p className="book-sub">{b.subtitle}</p> : null}
        {b.blurb ? <p className="book-blurb">{b.blurb}</p> : null}
      </div>
      <BookLinks book={b} />
    </article>
  );
  return (
    <div className="landing-wrap">
      <PageMeta
        title="Books by the Almanac's Editor — Hudson Valley Almanac"
        description="Guidebooks to the Hudson Valley, Catskills, and Capital Region by Devlin Foster, the editor of the Hudson Valley Almanac."
        canonical={canonical}
      />
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="books-wrap">
        <nav className="books-nav">
          <Link to="/guides" className="back-link">← Back to Guides &amp; Books</Link>
        </nav>
        <header className="landing-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac · About the editor</div>
          <h1 className="landing-title">Books by the Almanac's Editor</h1>
          <p className="books-intro">
            I'm Devlin Foster, and I put the Almanac together. Along the way I've written guidebooks to this part of New York, many built from
            the same research. Listings in the Almanac are free; these are here for anyone who wants to go deeper.
          </p>
        </header>
        <div className="books-grid">{out.map(card)}</div>
        {soon.length ? (
          <section className="books-section" aria-labelledby="books-soon">
            <h2 id="books-soon" className="books-section-title">Coming soon</h2>
            <div className="books-grid">{soon.map(card)}</div>
          </section>
        ) : null}
        {more.length ? (
          <section className="books-section books-more" aria-labelledby="books-more">
            <h2 id="books-more" className="books-section-title">Also by Devlin Foster</h2>
            {groups.map((g) => (
              <div key={g}>
                <h3>{g}</h3>
                <div className="books-more-list">
                  {more.filter((b) => (b.group_label || "More") === g).map((b) => (
                    <div key={b.slug} id={b.slug} className="books-more-item">
                      <BookCover book={b} className="books-more-cover" />
                      <div className="books-more-text">
                        <div className="t">{b.title}</div>
                        {b.subtitle ? <div className="s">{b.subtitle}</div> : null}
                        <BookLinks book={b} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        ) : null}
      </div>
      <div id="books-notify" />
      <Footer />
    </div>
  );
}

// A regional book shown in context on a county page. Reuses the .rambles-card
// styling so it matches the existing book cards on the site.
function BookContextCard({ book }) {
  const first = Array.isArray(book.links) ? book.links[0] : null;
  return (
    <aside className="rambles-card" aria-label={`Guidebook: ${book.title}`}>
      <div className="rambles-card-body">
        <div className="rambles-eyebrow">{book.status === "free" ? "Free · From the Almanac's editor" : "Guidebook · From the Almanac's editor"}</div>
        <div className="rambles-title">{book.title}</div>
        {book.blurb ? <p className="rambles-desc">{book.blurb}</p> : null}
      </div>
      <Link className="rambles-cta" to={`/books#${book.slug}`}>
        {book.status === "free" ? "Get the free book" : "About this book"}
      </Link>
    </aside>
  );
}

export function NotFoundPage() {
  return (
    <div className="listing-page-wrap">
      <Head>
        <title>Page not found — Hudson Valley Almanac</title>
        <meta name="robots" content="noindex" />
      </Head>
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/" className="back-link">← Back to all resources</Link>
      </div>
      <div className="listing-page-article">
        <div style={{ background: "#F5F6F0", border: "2px solid #1C3A5E", padding: 40, textAlign: "center" }}>
          <div style={{ fontFamily: "'Libre Baskerville',serif", fontSize: 48, fontWeight: 700, color: "#C4862D", marginBottom: 8 }}>404</div>
          <div style={{ fontFamily: "'Libre Baskerville',serif", fontSize: 24, fontWeight: 700, marginBottom: 8 }}>Page not found</div>
          <p style={{ color: "#4A6472", fontStyle: "italic", marginBottom: 24 }}>We couldn't find the page you were looking for. It may have moved or never existed.</p>
          <Link to="/" className="btn-primary" style={{ display: "inline-block", textDecoration: "none" }}>Go to the homepage</Link>
          <p style={{ marginTop: 20 }}>
            Or try <Link to="/map">the map</Link>, <Link to="/guides">Guides &amp; Books</Link>, <Link to="/farm-trails">Farm Trails</Link>, <Link to="/beverage-trails">Beverage Trails</Link>, or <Link to="/news">the news</Link>.
          </p>
        </div>
        <DirectoryLinks headingLevel="h3" />
      </div>
      <Footer />
    </div>
  );
}

function newsInline(text) {
  const parts = [];
  const re = /\[([^\]]+)\]\(([^)]+)\)|\*([^*]+)\*/g;
  let last = 0, m, k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) {
      const href = m[2];
      parts.push(href.startsWith("/")
        ? <Link key={k++} to={href}>{m[1]}</Link>
        : <a key={k++} href={href} target="_blank" rel="noopener noreferrer">{m[1]}</a>);
    } else {
      parts.push(<em key={k++}>{m[3]}</em>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function NewsBody({ post }) {
  const blocks = [];
  let list = null;
  post.body.forEach((para, i) => {
    if (para.startsWith("- ")) {
      if (!list) { list = []; blocks.push({ type: "ul", items: list, key: i }); }
      list.push(para.slice(2));
      return;
    }
    list = null;
    blocks.push({ type: para.startsWith("### ") ? "h3" : para.startsWith("## ") ? "h2" : "p", text: para.replace(/^#{2,3} /, ""), key: i });
  });
  return (
    <div className="about-body">
      {blocks.map((b) =>
        b.type === "ul" ? (
          <ul key={b.key} className="news-list">{b.items.map((it, j) => <li key={j}>{newsInline(it)}</li>)}</ul>
        ) : b.type === "h2" ? (
          <h2 key={b.key} className="news-subhead">{b.text}</h2>
        ) : b.type === "h3" ? (
          <h3 key={b.key} className="news-minihead">{b.text}</h3>
        ) : (
          <p key={b.key}>{newsInline(b.text)}</p>
        )
      )}
    </div>
  );
}

// /news (page 1) and /news/page/:page. NEWS_POSTS is already newest-first
// (scripts/snapshot.mjs orders by publish_date desc, id desc).
function NewsIndexPage() {
  const { page: pageParam } = useParams();
  const totalPages = Math.max(Math.ceil(NEWS_POSTS.length / NEWS_PAGE_SIZE), 1);
  const page = pageParam === undefined ? 1 : Number(pageParam);
  // /news/page/1 and out-of-range or non-numeric pages don't exist.
  if (pageParam !== undefined && (!/^\d+$/.test(pageParam) || page < 2 || page > totalPages)) {
    return <NotFoundPage />;
  }
  const pagePath = (n) => (n === 1 ? "/news" : `/news/page/${n}`);
  const posts = NEWS_POSTS.slice((page - 1) * NEWS_PAGE_SIZE, page * NEWS_PAGE_SIZE);
  return (
    <div className="listing-page-wrap">
      <PageMeta
        title={page === 1 ? "News — Hudson Valley Almanac" : `News, Page ${page} — Hudson Valley Almanac`}
        description="Updates from the Hudson Valley Almanac: new listings, new guides, and what's changed in the directory."
        canonical={`${SITE_ORIGIN}${pagePath(page)}`}
      />
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/" className="back-link">← Back to all resources</Link>
      </div>
      <div className="listing-page-article">
        <header className="listing-page-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac · News{page > 1 ? ` · Page ${page}` : ""}</div>
          <h1 className="listing-page-title">News from the Almanac</h1>
        </header>
        <div className="listing-page-body">
          {posts.map((post) => (
            <article key={post.slug} className="news-card">
              <div className="news-date">{post.date}</div>
              <h2 className="news-card-title">
                <Link to={`/news/${post.slug}`}>{post.title}</Link>
              </h2>
              <p className="about-lede">{post.summary}</p>
              <Link to={`/news/${post.slug}`} className="back-link">Read the full update →</Link>
            </article>
          ))}
          {totalPages > 1 && (
            <nav className="news-pager" aria-label="News pages">
              {page > 1 ? <Link to={pagePath(page - 1)} className="back-link" rel="prev">← Newer</Link> : <span />}
              <span className="news-pager-count">Page {page} of {totalPages}</span>
              {page < totalPages ? <Link to={pagePath(page + 1)} className="back-link" rel="next">Older →</Link> : <span />}
            </nav>
          )}
        </div>
      </div>
      <Footer />
    </div>
  );
}

function NewsPostPage() {
  const { slug } = useParams();
  const openSubmitForm = useOpenSubmitForm();
  const post = NEWS_POSTS.find((p) => p.slug === slug);
  if (!post) return <NotFoundPage />;
  return (
    <div className="listing-page-wrap">
      <PageMeta
        title={`${post.title} — Hudson Valley Almanac`}
        description={post.summary}
        canonical={`${SITE_ORIGIN}/news/${post.slug}`}
      />
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <Link to="/" className="back-link">← Back to all resources</Link>
        <Link to="/news" className="back-link">All news →</Link>
      </div>
      <div className="listing-page-article">
        <header className="listing-page-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac · {post.date}</div>
          <h1 className="listing-page-title">{post.title}</h1>
        </header>
        <div className="listing-page-body">
          <p className="about-lede">{post.summary}</p>
          <NewsBody post={post} />
          <div className="about-support">
            <p className="about-support-lead">Want your business in the Almanac? It's free.</p>
            <button type="button" className="news-cta" onClick={openSubmitForm}>Submit a Listing</button>
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );
}

// Static About page. Built on the same single-page shell as the fire-towers /
// listing pages (topbar, back-link, masthead, cream body panel, Footer) so it
// sits inside the normal layout. Copy is intentionally verbatim from the spec.
function AboutPage() {
  const openSubmitForm = useOpenSubmitForm();
  return (
    <div className="listing-page-wrap">
      <PageMeta
        title="About the Almanac — Hudson Valley Almanac"
        description={ABOUT_DESCRIPTION}
        canonical={`${SITE_ORIGIN}/about`}
      />
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/" className="back-link">← Back to all resources</Link>
      </div>
      <div className="listing-page-article">
        <header className="listing-page-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac · About</div>
          <h1 className="listing-page-title">About the Almanac</h1>
        </header>
        <div className="listing-page-body">
          <p className="about-lede">
            Your nosy, enthusiastic friend who knows every farm stand, fire tower, and good cider in the Hudson Valley.
          </p>
          <div className="about-body">
            <p>
              I'm Devlin Foster, and I made the Hudson Valley Almanac because I kept wanting to know where the good stuff was. The farm with the honor-system egg fridge, the brewery at the end of a dirt road, the fire tower worth the climb. No single place had it all, so I started writing it down. Then I didn't stop.
            </p>
            <p>
              Today the Almanac has {LISTING_COUNT ? `${LISTING_COUNT} listings` : "listings"} across the Hudson Valley, the Catskills, and the Capital Region: farm stands and orchards, meat farms and creameries, maple producers and cideries, markets, makers, feed stores, and the people who keep rural life running. Every listing is written in the Almanac's own words, and I check the links regularly and fix what's broken. Farther west, the Almanac has a sister site, the{" "}
              <a href="https://www.mohawkvalleyalmanac.com" target="_blank" rel="noopener noreferrer">Mohawk Valley Almanac</a>.
            </p>
            <p>
              <strong>Free to be listed, always.</strong> Listings are free. Businesses can pay to be Featured, and Featured listings are always labeled. The details are on the <Link to="/advertise">Advertise</Link> page.
            </p>
            <p>
              Run a farm, farm stand, market, or small business in the region? Click{" "}
              <button type="button" className="link-button" onClick={openSubmitForm}>Submit a Listing</button>{" "}
              at the top of any page and fill out the short form: your business name, what you do, where you are, and how people can reach you. It only takes a few minutes. Every submission is checked before it goes live, and most appear by the next morning. And if you spot something out of date, click Report an Error and I'll fix it.
            </p>
            <p>
              It's free, and it'll stay free. But servers don't run on enthusiasm, and neither do I (well, mostly enthusiasm, plus coffee). If the Almanac has saved you from a bad afternoon or sent you somewhere great, you can buy me one. It keeps the lights on, keeps me independent, and funds the next dirt-road detour.
            </p>
            <p>
              No pressure. But if you do, thanks. You're keeping a very specific obsession alive.
            </p>
            <p>
              I also write guidebooks to this part of New York, many of them built from what I've learned putting the Almanac together. You'll find them on the <Link to="/books">Books</Link> page.
            </p>
          </div>
          <div className="about-support">
            <p className="about-support-lead">Like what you've found here?</p>
            <SupportButton href={BMC_SUPPORT_URL} />
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );
}

// The sample card on /advertise. 555-01xx and example.com are reserved for
// examples, so neither points at a real business.
const ADVERTISE_SAMPLE = {
  name: "Your Farm Name",
  category: "food",
  town: "Your Town",
  county: "Your County",
  meta: "Farm stand - Your Town, Your County",
  description: "Your full description appears here: what you grow, make or sell, when you're open, and anything a visitor should know before they drive out.",
  website: "https://www.example.com",
  phone: "(555) 555-0100",
  hours: "Daily 9am-5pm, May through October",
  tags: ["Farm Stand", "Pick Your Own"],
};

// /advertise: paid Featured listings. Linked from the footer and the About
// page, not the header. The form saves to public.advertise_inquiries, the way
// Submit a Listing saves to public.listings; no payment happens on the site.
function AdvertisePage() {
  const [form, setForm] = useState({ business_name: "", contact_name: "", email: "", phone: "", message: "" });
  const [state, setState] = useState("idle"); // idle | sending | sent | error
  const [problem, setProblem] = useState("");
  // Same spam checks as Submit a Listing (src/utils/advertise-inquiry.js).
  const [honeypot, setHoneypot] = useState("");
  const renderedAt = useRef(Date.now());
  const inFlight = useRef(false);
  const fid = useId();
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  async function handleSubmit(e) {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setState("sending");
    setProblem("");
    try {
      const outcome = await submitInquiry(supabase, form, { honeypot, renderedAt: renderedAt.current });
      if (outcome.result === "invalid") { setProblem(outcome.message); setState("idle"); }
      else if (outcome.result === "ignored") setState("idle");
      else { trackEvent("advertise_inquiry"); setState("sent"); }
    } catch (err) {
      setState("error");
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <div className="listing-page-wrap">
      <PageMeta
        title="Advertise — Hudson Valley Almanac"
        description="Feature your farm or business in the Hudson Valley Almanac for $149 a year, price locked for founding members. Listings stay free, and Featured listings are always labeled."
        canonical={`${SITE_ORIGIN}/advertise`}
      />
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/" className="back-link">← Back to all resources</Link>
      </div>
      <div className="listing-page-article">
        <header className="listing-page-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac · Advertise</div>
          <h1 className="listing-page-title">Advertise with the Almanac</h1>
        </header>
        <div className="listing-page-body">
          <p className="about-lede">
            People use the Almanac to find farms, farm stands, CSAs, markets, and rural businesses across the Hudson Valley. Listings are free. Businesses can pay to be Featured.
          </p>
          <div className="about-body advertise-body">
            <section aria-labelledby="advertise-featured">
              <h2 id="advertise-featured">Featured listing</h2>
              <p className="advertise-price"><strong>$149 a year, price locked for founding members.</strong> Founding spots are limited.</p>
              <p>A Featured listing gets:</p>
              <ul>
                <li>Top placement on its county page and its category page</li>
                <li>A "Featured" badge</li>
                <li>Its full description, website, phone, and hours shown prominently</li>
              </ul>
              <p>Like every listing in the Almanac, Featured listings are text only.</p>
            </section>

            <section aria-labelledby="advertise-honest">
              <h2 id="advertise-honest">How Featured works</h2>
              <p>
                Featured listings are always labeled, and the badge shows the placement is paid. I never change a business's facts or hide a drawback because it advertises. Paid placement only changes the order on county and category pages.
              </p>
            </section>

            <section aria-labelledby="advertise-sample">
              <h2 id="advertise-sample">Sample</h2>
              <div className="advertise-sample">
                <FeaturedCard d={ADVERTISE_SAMPLE} sample />
              </div>
            </section>

            <section aria-labelledby="advertise-start">
              <h2 id="advertise-start">Get started</h2>
              <p>
                Fill in the form and I'll be in touch. Nothing is paid on this site: after you sign up, I send a PayPal invoice for $149, which you can pay by card or with PayPal.
              </p>
              {state === "sent" ? (
                <div className="advertise-sent" role="status">
                  <p><strong>Thanks! I got it.</strong> I'll email you within a few days.</p>
                </div>
              ) : (
                <form className="submit-form advertise-form" onSubmit={handleSubmit} noValidate>
                  <label htmlFor={`${fid}-business`}>Business name</label>
                  <input id={`${fid}-business`} value={form.business_name} onChange={set("business_name")} maxLength={INQUIRY_MAX_LENGTHS.business_name} autoComplete="organization" required />
                  <div className="form-row">
                    <div>
                      <label htmlFor={`${fid}-name`}>Your name</label>
                      <input id={`${fid}-name`} value={form.contact_name} onChange={set("contact_name")} maxLength={INQUIRY_MAX_LENGTHS.contact_name} autoComplete="name" required />
                    </div>
                    <div>
                      <label htmlFor={`${fid}-email`}>Email</label>
                      <input id={`${fid}-email`} type="email" value={form.email} onChange={set("email")} maxLength={INQUIRY_MAX_LENGTHS.email} autoComplete="email" required />
                    </div>
                  </div>
                  <label htmlFor={`${fid}-phone`}>Phone (optional)</label>
                  <input id={`${fid}-phone`} type="tel" value={form.phone} onChange={set("phone")} maxLength={INQUIRY_MAX_LENGTHS.phone} autoComplete="tel" />
                  <label htmlFor={`${fid}-message`}>Message (optional)</label>
                  <textarea id={`${fid}-message`} rows={5} value={form.message} onChange={set("message")} maxLength={INQUIRY_MAX_LENGTHS.message} />
                  {/* Honeypot: hidden from people and screen readers, so only bots
                      fill it. A filled one shows the thank-you without inserting. */}
                  <div aria-hidden="true" className="newsletter-hp">
                    <label htmlFor={`${fid}-ref`}>Leave this field empty</label>
                    <input id={`${fid}-ref`} name="company_website" type="text" tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} />
                  </div>
                  {problem ? <p className="advertise-problem" role="alert">{problem}</p> : null}
                  {state === "error" ? (
                    <p className="advertise-problem" role="alert">That didn't go through. Please try again, or email <a href={`mailto:${CONTACT_EMAIL}?subject=Featured listing`}>{CONTACT_EMAIL}</a>.</p>
                  ) : null}
                  <button type="submit" className="btn-primary" disabled={state === "sending"}>
                    {state === "sending" ? "Sending" : "Send"}
                  </button>
                </form>
              )}
              <p className="advertise-email-note">
                You can also email <a href={`mailto:${CONTACT_EMAIL}?subject=Featured listing`}>{CONTACT_EMAIL}</a>. I reply within a few days.
              </p>
            </section>
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );
}

// The free PDF guides on /guides, in their groups. Files live in
// public/downloads/ under a lowercase-hyphen name; `download` is the filename
// the visitor's copy is saved as (the original HVA_ name). `page` links the
// guides that also have an online page. Descriptions are the PDFs' own
// cover subtitles.
const PDF_GUIDES_AS_OF = "October 11, 2026";
const PDF_GUIDE_GROUPS = [
  {
    title: "Seasonal and local",
    guides: [
      { title: "Fall Harvest", file: "fall-harvest", download: "HVA_Fall_Harvest.pdf", page: "/fall-harvest", blurb: "Apple picking, pumpkins, cider, and hayrides across the Hudson Valley, one good Saturday at a time." },
      { title: "Farm Stands Open in Winter", file: "farm-stands-open-in-winter", download: "HVA_Farm_Stands_Open_in_Winter.pdf", blurb: "Where to buy local when the stands close, and the farmers markets that stay open through the cold." },
      { title: "Rainy Day Almanac", file: "rainy-day-almanac", download: "HVA_Rainy_Day_Almanac.pdf", blurb: "Tasting rooms, cheese counters, and working studios for the days you'd rather be inside." },
      { title: "Local Holiday Gift Guide", file: "local-holiday-gift-guide", download: "HVA_Local_Holiday_Gift_Guide.pdf", blurb: "Trees, maple syrup, and honey from Hudson Valley farms." },
      { title: "Cheese & Dairy Trail", file: "cheese-and-dairy-trail", download: "HVA_Cheese_and_Dairy_Trail.pdf", blurb: "Cheesemakers, creameries, and dairies across the Hudson Valley." },
      { title: "Eggs, Chickens & Turkeys", file: "eggs-chickens-and-turkeys", download: "HVA_Eggs_Chickens_and_Turkeys.pdf", blurb: "How to buy from a farm, plus where to find eggs and Thanksgiving turkeys." },
    ],
  },
  {
    title: "Buying local",
    guides: [
      { title: "How to Buy a Share", file: "how-to-buy-a-share", download: "HVA_How_to_Buy_a_Share.pdf", blurb: "What a CSA, a farm share, and a meat share are, how they work, and what to ask before you pay." },
      { title: "Buy Local on a Budget", file: "buy-local-on-a-budget", download: "HVA_Buy_Local_on_a_Budget.pdf", blurb: "Ways to stretch your food dollars at farm stands and farmers markets, including SNAP and market coupons." },
      { title: "Stock Your Freezer from Local Farms", file: "stock-your-freezer", download: "HVA_Stock_Your_Freezer.pdf", blurb: "How to plan, buy, store, and thaw local meat so a freezer full of it stays safe and tastes good." },
      { title: "Preserve the Harvest", file: "preserve-the-harvest", download: "HVA_Preserve_the_Harvest.pdf", blurb: "Freezing, drying, and canning basics for the food you pick up from local farms." },
    ],
  },
  {
    title: "For farms",
    guides: [
      { title: "Put Your Farm on the Map", file: "put-your-farm-on-the-map", download: "HVA_Put_Your_Farm_on_the_Map.pdf", page: "/put-your-farm-on-the-map", blurb: "A day-by-day planner to get your farm stand, homegrown products and small food business found." },
      { title: "Sell at a Farmers Market", file: "sell-at-a-farmers-market", download: "HVA_Sell_at_a_Farmers_Market.pdf", blurb: "A step-by-step planner for getting your table into your first market, and keeping it there." },
      { title: "Run a Farm Stand", file: "run-a-farm-stand", download: "HVA_Run_a_Farm_Stand.pdf", blurb: "A short checklist for opening, stocking, pricing, and promoting a roadside stand." },
      { title: "Farm Social Media in 30 Minutes a Week", file: "farm-social-media-30-minutes", download: "HVA_Farm_Social_Media_30_Minutes.pdf", blurb: "A simple weekly routine for a farm that would rather be farming." },
      { title: "Take Your Farm into SNAP and Market Incentives", file: "snap-and-market-incentives-for-farms", download: "HVA_SNAP_and_Market_Incentives_for_Farms.pdf", blurb: "How New York farms and farm stands can accept SNAP, WIC and Senior FMNP checks, FreshConnect checks, and Double Up Food Bucks." },
      { title: "Keep It Going in Winter", file: "keep-it-going-in-winter", download: "HVA_Keep_It_Going_in_Winter.pdf", blurb: "Ten small jobs for the quiet months, so your customers remember you and your spring starts ahead." },
    ],
  },
];

// Guides & Books — the landing page the header's Guides & Books label links to,
// and where the guide and book pages' back links go. The online free guides
// (GUIDE_LINKS, as in the dropdown), then the free PDF guides in their groups
// (PDF_GUIDE_GROUPS), then the books. Same shell and card grid as the trail
// indexes.
function GuidesIndexPage() {
  const canonical = `${SITE_ORIGIN}/guides`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Guides & Books — Hudson Valley Almanac",
    url: canonical,
  };
  const books = [
    { to: "/books", label: "Books by the Almanac's Editor", blurb: "Guidebooks to the Hudson Valley, Catskills, and Capital Region by Devlin Foster, the editor of the Almanac.", cta: "See the books →" },
    { to: "/freezer-full", label: "Freezer Full: the farm list", blurb: "The up-to-date list of farms that sell beef, pork, lamb, and poultry direct, from the book Freezer Full.", cta: "See the list →" },
  ];
  return (
    <div className="landing-wrap">
      <PageMeta
        title="Guides & Books — Hudson Valley Almanac"
        description="Free guides to the Hudson Valley, Catskills, and Capital Region — farm trails, fall harvest, fire towers, and free PDF guides to buying local and selling from the farm — plus guidebooks by the Almanac's editor."
        canonical={canonical}
      />
      <Head>
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Head>
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/" className="back-link">← Back to all resources</Link>
      </div>
      <div className="landing-article">
        <header className="landing-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac</div>
          <h1 className="landing-title">Guides &amp; Books</h1>
          <p className="landing-sub">Free guides to getting out into the Valley, and books for anyone who wants to go deeper.</p>
        </header>

        <h2 className="trail-h2">Free Guides</h2>
        <div className="trail-grid">
          {GUIDE_LINKS.map((g) => (
            <Link key={g.to} to={g.to} className="trail-card">
              <div className="trail-card-area">Free guide</div>
              <div className="trail-card-name">{g.label}</div>
              <p className="trail-card-blurb">{g.blurb}</p>
              <span className="trail-card-cta">Open the guide →</span>
            </Link>
          ))}
        </div>

        <p className="guides-pdf-note">
          The guides below are free PDFs to download and print, with nothing to sign up for. Listings in the guides are as of {PDF_GUIDES_AS_OF}.
        </p>
        {PDF_GUIDE_GROUPS.map((group) => (
          <Fragment key={group.title}>
            <h2 className="trail-h2">{group.title}</h2>
            <div className="trail-grid">
              {group.guides.map((g) => (
                // Not one big link like the cards above: each card has its own
                // download link (and maybe a page link), and a link can't sit
                // inside another link.
                <div key={g.file} className="trail-card pdf-card">
                  <div className="trail-card-area">Free guide · PDF</div>
                  <div className="trail-card-name">{g.title}</div>
                  <p className="trail-card-blurb">{g.blurb}</p>
                  <div className="pdf-card-links">
                    <a className="pdf-card-download" href={`/downloads/${g.file}.pdf`} download={g.download} aria-label={`Free download: ${g.title} (PDF)`}>
                      Free download · PDF
                    </a>
                    {g.page ? <Link className="pdf-card-online" to={g.page}>or read it online →</Link> : null}
                  </div>
                </div>
              ))}
            </div>
          </Fragment>
        ))}

        <h2 className="trail-h2">Books</h2>
        <div className="trail-grid">
          {books.map((b) => (
            <Link key={b.to} to={b.to} className="trail-card">
              <div className="trail-card-area">Books</div>
              <div className="trail-card-name">{b.label}</div>
              <p className="trail-card-blurb">{b.blurb}</p>
              <span className="trail-card-cta">{b.cta}</span>
            </Link>
          ))}
        </div>
      </div>
      <Footer />
    </div>
  );
}

// Farm Trails index — the day-trip guide series landing. Published guides render
// as cards; the rest appear as a "coming soon" list so the series scope is
// visible. Built on the county/category landing shell (navy masthead + cream
// article + Footer).
function FarmTrailsIndexPage() {
  const canonical = `${SITE_ORIGIN}/farm-trails`;
  const upcoming = FARM_TRAILS.filter((g) => !g.published && g.series !== "beverage");
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Farm Trails — Hudson Valley Almanac",
    url: canonical,
  };
  return (
    <div className="landing-wrap">
      <PageMeta
        title="Farm Trails — Day-Trip Guides — Hudson Valley Almanac"
        description="Self-guided day trips through the Hudson Valley's best farm country — one good Saturday at a time. Farm stands, sugarhouses, makers, and the back roads that connect them."
        canonical={canonical}
      />
      <Head>
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Head>
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/guides" className="back-link">← Back to Guides &amp; Books</Link>
      </div>
      <div className="landing-article">
        <header className="landing-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac</div>
          <h1 className="landing-title">Farm Trails</h1>
          <p className="landing-sub">Self-guided day trips through the Valley's best farm country — one good Saturday at a time.</p>
        </header>
        <p className="trail-lede">
          Every Farm Trail is a real, drivable loop: a morning farm stand, a sugarhouse or a cidery, a maker or two, somewhere good for lunch, and the back roads that string them together. No ads, nothing to sign up for — just a day worth taking.
        </p>

        <div className="trail-grid">
          {PUBLISHED_DAY_TRIP_TRAILS.map((g) => (
            <Link key={g.slug} to={`/farm-trails/${g.slug}`} className="trail-card">
              <div className="trail-card-area">{g.area}</div>
              <div className="trail-card-name">{g.title}</div>
              <p className="trail-card-blurb">{g.blurb}</p>
              <span className="trail-card-cta">Read the guide →</span>
            </Link>
          ))}
        </div>

        {upcoming.length > 0 && (
          <div className="trail-soon">
            <div className="trail-soon-label">More trails on the way</div>
            <ul className="trail-soon-list">
              {upcoming.map((g) => (
                <li key={g.slug}>
                  <span className="trail-soon-name">{g.title}</span>{" "}
                  <span className="trail-soon-area">— {g.area}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="trail-crosslinks">
          Looking for cideries, breweries, distilleries, and wineries instead? See <strong><Link to="/beverage-trails">Beverage Trails</Link></strong>, or maple, makers, fairs, and more on <strong><Link to="/explore-by-theme">Explore by Theme</Link></strong>.
        </p>
        <p className="trail-crosslinks">
          Run a farm stand or sell food from home? <strong><Link to="/put-your-farm-on-the-map">Put Your Farm on the Map</Link></strong> is a free day-by-day planner for getting found.
        </p>
      </div>
      <Footer />
    </div>
  );
}

// Beverage Trails index — the craft-beverage guide series landing, sibling to
// Farm Trails. Same shell and card grid; the guides themselves still live at
// /farm-trails/:slug (unchanged URLs — several are already shared/linked), so
// this page is purely a second front door into the same guide content.
function BeverageTrailsIndexPage() {
  const canonical = `${SITE_ORIGIN}/beverage-trails`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Beverage Trails — Hudson Valley Almanac",
    url: canonical,
  };
  return (
    <div className="landing-wrap">
      <PageMeta
        title="Beverage Trails — Cideries, Breweries, Distilleries & Wineries — Hudson Valley Almanac"
        description="Guides to the Hudson Valley's craft-beverage scene — roughly 180 cideries, breweries, distilleries, and wineries, region-wide and county by county."
        canonical={canonical}
      />
      <Head>
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Head>
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/guides" className="back-link">← Back to Guides &amp; Books</Link>
      </div>
      <div className="landing-article">
        <header className="landing-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac</div>
          <h1 className="landing-title">Beverage Trails</h1>
          <p className="landing-sub">Cideries, breweries, distilleries, and wineries across the Valley — one region-wide guide, and one for every corner of it.</p>
        </header>
        <p className="trail-lede">
          Roughly 180 craft-beverage producers are in the directory — more than any other single thing the Almanac tracks besides the farms themselves. Start with the region-wide guide for the history and the big picture, or jump straight to your corner of the Valley.
        </p>

        <div className="trail-grid">
          {PUBLISHED_BEVERAGE_TRAILS.map((g) => (
            <Link key={g.slug} to={`/farm-trails/${g.slug}`} className="trail-card">
              <div className="trail-card-area">{g.area}</div>
              <div className="trail-card-name">{g.title}</div>
              <p className="trail-card-blurb">{g.blurb}</p>
              <span className="trail-card-cta">Read the guide →</span>
            </Link>
          ))}
        </div>

        <p className="trail-crosslinks">
          Looking for farm stands, sugarhouses, and day-trip loops instead? See <strong><Link to="/farm-trails">Farm Trails</Link></strong>, or browse maple, makers, fairs, and more on <strong><Link to="/explore-by-theme">Explore by Theme</Link></strong>.
        </p>
      </div>
      <Footer />
    </div>
  );
}

// Explore by Theme index — the third guide series, sibling to Farm Trails and
// Beverage Trails, covering the grab-bag of everything else in the directory:
// maple, farm stands, makers, heritage breeds, fairs, the outdoors, and
// cannabis. Same shell and card grid; guides live at /farm-trails/:slug
// (unchanged URLs, same as the beverage series).
function ThemeTrailsIndexPage() {
  const canonical = `${SITE_ORIGIN}/explore-by-theme`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Explore by Theme — Hudson Valley Almanac",
    url: canonical,
  };
  return (
    <div className="landing-wrap">
      <PageMeta
        title="Explore by Theme — Hudson Valley Almanac"
        description="21 free guides to local farms and makers across the Hudson Valley, Catskills, and Capital Region — Christmas tree farms, creameries, meat shares, honor-system farm stands, cut flowers, century farms, farmers' markets that take SNAP, and more."
        canonical={canonical}
      />
      <Head>
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Head>
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/guides" className="back-link">← Back to Guides &amp; Books</Link>
      </div>
      <div className="landing-article">
        <header className="landing-masthead">
          <div className="listing-page-eyebrow">Hudson Valley Almanac</div>
          <h1 className="landing-title">Explore by Theme</h1>
          <p className="landing-sub">The rest of the directory, sorted by theme instead of by county — maple, makers, heritage breeds, fairs, the outdoors, and more.</p>
        </header>
        <p className="trail-lede">
          Farm Trails covers day-trip loops and Beverage Trails covers cideries, breweries, distilleries, and wineries. Everything else in the directory worth its own guide lives here.
        </p>

        <div className="trail-grid">
          {PUBLISHED_THEME_TRAILS.map((g) => (
            <Link key={g.slug} to={`/farm-trails/${g.slug}`} className="trail-card">
              <div className="trail-card-area">{g.area}</div>
              <div className="trail-card-name">{g.title}</div>
              <p className="trail-card-blurb">{g.blurb}</p>
              <span className="trail-card-cta">Read the guide →</span>
            </Link>
          ))}
        </div>

        <p className="trail-crosslinks">
          Looking for day-trip loops or the craft-beverage scene instead? See <strong><Link to="/farm-trails">Farm Trails</Link></strong> or <strong><Link to="/beverage-trails">Beverage Trails</Link></strong>.
        </p>
      </div>
      <Footer />
    </div>
  );
}

// A single Farm Trails guide. Metadata comes from farm-trails-index.js; the prose
// body (with inline listing links) from farm-trails-bodies.jsx. Reuses the
// single-listing reading shell, same as the About page.
function FarmTrailGuidePage() {
  const { slug } = useParams();
  const guide = farmTrailBySlug(slug);
  const Body = FARM_TRAIL_BODIES[slug];
  if (!guide || !guide.published || !Body) return <NotFoundPage />;
  const canonical = `${SITE_ORIGIN}/farm-trails/${guide.slug}`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: guide.title,
    description: guide.metaDescription,
    url: canonical,
    isPartOf: { "@type": "CreativeWorkSeries", name: "Farm Trails", url: `${SITE_ORIGIN}/farm-trails` },
    publisher: { "@type": "Organization", name: "Hudson Valley Almanac", url: SITE_ORIGIN },
  };
  return (
    <div className="listing-page-wrap">
      <PageMeta
        title={`${guide.title} — Farm Trails — Hudson Valley Almanac`}
        description={guide.metaDescription}
        canonical={canonical}
        ogType="article"
      />
      <Head>
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Head>
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/farm-trails" className="back-link">← All Farm Trails</Link>
      </div>
      <div className="listing-page-article">
        <header className="listing-page-masthead">
          <div className="listing-page-eyebrow">Farm Trails · {guide.area}</div>
          <h1 className="listing-page-title">{guide.title}</h1>
          <p className="listing-page-sub">A Hudson Valley Almanac day-trip guide</p>
        </header>
        <div className="listing-page-body trail-body">
          <Body />
        </div>
      </div>
      <Footer />
    </div>
  );
}

// "Put Your Farm on the Map": a free planner for people who sell from home.
// The landing page (download buttons, what's inside, table of contents) plus
// one web page per section at /put-your-farm-on-the-map/<slug>
// (src/PutYourFarmSection.jsx, a lazy route). The section text comes from
// src/data/put-your-farm-guide.json, built from the .docx in public/downloads/
// by scripts/put-your-farm-guide.py.
export const PUT_YOUR_FARM_FILES = {
  docx: "/downloads/put-your-farm-on-the-map.docx",
  pdf: "/downloads/put-your-farm-on-the-map.pdf",
};
export const PUT_YOUR_FARM_TITLE = "Put Your Farm on the Map";
const PUT_YOUR_FARM_SUBTITLE = "A Day-by-Day Planner to Get Your Farm Stand, Homegrown Products and Small Food Business Found";

function PutYourFarmDownloads() {
  return (
    <section className="guide-download" aria-labelledby="guide-download-title">
      <div className="rambles-eyebrow">Free download</div>
      <h2 id="guide-download-title" className="rambles-title">Download the guide</h2>
      <p className="rambles-desc">It's free, with nothing to sign up for. The same guide in two formats: the Word file to edit, the PDF to print.</p>
      <div className="guide-download-btns">
        <a className="guide-download-btn" href={PUT_YOUR_FARM_FILES.docx} download="HVA_Put_Your_Farm_on_the_Map.docx">
          Download the Word file (.docx)
        </a>
        <a className="guide-download-btn guide-download-btn-alt" href={PUT_YOUR_FARM_FILES.pdf} download="HVA_Put_Your_Farm_on_the_Map.pdf">
          Download the PDF
        </a>
      </div>
    </section>
  );
}

function PutYourFarmOnTheMapPage() {
  const canonical = `${SITE_ORIGIN}${PYF_BASE}`;
  const title = PUT_YOUR_FARM_TITLE;
  const subtitle = PUT_YOUR_FARM_SUBTITLE;
  const description = "A free, plain-English day-by-day planner to get your farm stand, homegrown products and small food business found. Read it here one day at a time, or download it as a Word file or PDF, with nothing to sign up for.";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: title,
    alternativeHeadline: subtitle,
    description,
    url: canonical,
    isAccessibleForFree: true,
    author: { "@type": "Person", name: "Devlin Foster" },
    publisher: { "@type": "Organization", name: "Hudson Valley Almanac", url: SITE_ORIGIN },
    hasPart: PYF_TOC.map((t) => ({ "@type": "WebPage", name: pyfDisplayTitle(t), url: `${SITE_ORIGIN}${pyfPath(t.slug)}` })),
    associatedMedia: [
      { "@type": "MediaObject", contentUrl: `${SITE_ORIGIN}${PUT_YOUR_FARM_FILES.docx}`, encodingFormat: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
      { "@type": "MediaObject", contentUrl: `${SITE_ORIGIN}${PUT_YOUR_FARM_FILES.pdf}`, encodingFormat: "application/pdf" },
    ],
  };
  const p = pyfPath;
  return (
    <div className="listing-page-wrap pyf-wrap">
      <PageMeta
        title={`${title} — Free Guide — Hudson Valley Almanac`}
        description={description}
        canonical={canonical}
        ogType="article"
      />
      <Head>
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Head>
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/guides" className="back-link">← Back to Guides &amp; Books</Link>
      </div>
      <div className="listing-page-article">
        <header className="listing-page-masthead">
          <div className="listing-page-eyebrow">Guides · Get Found</div>
          <h1 className="listing-page-title">{title}</h1>
          <p className="listing-page-sub">{subtitle}</p>
        </header>
        <div className="listing-page-body trail-body">
          <PutYourFarmDownloads />

          <p className="trail-lede">A plain-English guide for people who sell from home. No technical skills. No expensive website. Free options first. Just one manageable job a day.</p>

          <p className="pyf-start"><Link className="pyf-start-btn" to={p("start")}>Start reading <span aria-hidden="true">→</span></Link></p>

          <h2 className="trail-h2">What's inside</h2>
          <ul className="trail-list">
            <li><Link to={p("day-1")}>17 one-job-a-day pages</Link> with tick-box checklists</li>
            <li>Your <Link to={p("day-2")}>Facebook Page</Link>, <Link to={p("day-4")}>taking payments</Link>, <Link to={p("day-5")}>Google Maps</Link>, <Link to={p("day-9")}>reviews and scams</Link></li>
            <li><Link to={p("day-11")}>Who to call about the rules</Link></li>
            <li><Link to={`${p("day-12")}#csa`}>If you run a CSA or farm share</Link></li>
            <li><Link to={p("day-13")}>Free farm directories</Link>, including Hudson Valley Bounty and the New York State Farm Directory</li>
            <li><Link to={p("day-17")}>Getting found offline</Link></li>
            <li><Link to={p("free-tools")}>Free tools</Link></li>
            <li><Link to={p("ai-helpers")}>A short guide to using AI helpers</Link>, including a prompt that writes prompts</li>
            <li><Link to={p("where-to-get-help")}>Where to get help in New York</Link></li>
          </ul>

          <PyfContents />

          <p className="guide-note">Prices last checked October 11, 2026. Apps change their screens, so the guide tells readers to look for the same words.</p>

          <p className="trail-close">By Devlin Foster, Hudson Valley Almanac</p>

          <p className="trail-crosslinks">
            More guides: <strong><Link to="/farm-trails">Farm Trails</Link></strong>, <strong><Link to="/beverage-trails">Beverage Trails</Link></strong>, <strong><Link to="/explore-by-theme">Explore by Theme</Link></strong> and <strong><Link to="/fire-towers">Fire Towers</Link></strong>, or everything on <strong><Link to="/guides">Guides &amp; Books</Link></strong>.
          </p>
        </div>
      </div>
      <Footer />
    </div>
  );
}

// Fall Harvest: a free guide to pick-your-own, orchards, pumpkins, cider,
// hayrides and harvest festivals. The sections come from the build-time
// listings snapshot (published only; see src/utils/fall-harvest.js), so every
// stop is in the prerendered HTML and the nightly rebuild keeps it current. A
// county select filters all sections at once; listings whose season has ended
// get the site's "Season ended" label and sort to the bottom of each section.
function FallHarvestPage() {
  const data = useLoaderData();
  const today = useLocalToday();
  const openSubmitForm = useOpenSubmitForm();
  const [county, setCounty] = useState("");
  const sections = data?.sections || [];
  const counties = data?.counties || [];
  const canonical = `${SITE_ORIGIN}/fall-harvest`;
  const description = "Apple picking, pumpkin patches, corn mazes, cider donuts, hayrides and harvest festivals across the Hudson Valley, Catskills and Capital Region, county by county, from the Hudson Valley Almanac.";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Fall Harvest — Hudson Valley Almanac",
    description,
    url: canonical,
    author: { "@type": "Person", name: "Devlin Foster" },
    publisher: { "@type": "Organization", name: "Hudson Valley Almanac", url: SITE_ORIGIN },
  };
  const countyLabel = (c) => (c && !NON_GEOGRAPHIC_COUNTIES.has(c) ? `${c} County` : c);
  return (
    <div className="listing-page-wrap">
      <PageMeta
        title="Fall Harvest — Apple Picking, Pumpkins, Cider & Hayrides — Hudson Valley Almanac"
        description={description}
        canonical={canonical}
      />
      <Head>
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Head>
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/guides" className="back-link">← Back to Guides &amp; Books</Link>
      </div>
      <div className="listing-page-article">
        <header className="listing-page-masthead">
          <div className="listing-page-eyebrow">Guides · Fall</div>
          <h1 className="listing-page-title">Fall Harvest</h1>
          <p className="listing-page-sub">Apple picking, pumpkins, cider, and hayrides across the Hudson Valley, one good Saturday at a time.</p>
        </header>
        <div className="listing-page-body trail-body">
          <p className="trail-lede">
            Fall is the busiest season on the farm calendar, and the best time to go and see it. I've gathered every orchard, pumpkin patch, cider stand, hayride and harvest festival in the Almanac into one place, sorted by what you want to do. Pick a county below to see only what's near you, then open any stop for its address, phone and directions.
          </p>
          <p>
            Fall hours change week to week, with the weather, the crop and how busy the weekend gets, so call ahead or check the farm's own page before you drive. A place marked "Season ended" is closed for the year, and those sit at the bottom of each list.
          </p>
          <p className="fh-byline">Devlin Foster, Hudson Valley Almanac</p>

          <div className="fh-filter">
            <label htmlFor="fh-county" className="fh-filter-label">County</label>
            <select id="fh-county" className="fh-select" value={county} onChange={(e) => setCounty(e.target.value)}>
              <option value="">All counties</option>
              {counties.map((c) => <option key={c} value={c}>{c} County</option>)}
            </select>
          </div>
          <nav className="fh-jump" aria-label="Sections">
            {sections.map((s) => <a key={s.id} href={`#${s.id}`}>{s.title}</a>)}
          </nav>

          {sections.map((s) => {
            const items = sortSeasonEndedLast(county ? s.items.filter((it) => it.county === county) : s.items, today);
            return (
              <section key={s.id} className="fh-section" aria-labelledby={s.id}>
                <h2 id={s.id} className="trail-h2">
                  {s.title} <span className="fh-count">{items.length}</span>
                </h2>
                {items.length ? (
                  <ul className="fh-list">
                    {items.map((it) => (
                      <li key={it.id}>
                        <Link to={`/listing/${it.slug}`} className="fh-stop">
                          <span className="fh-stop-name">{it.name}</span>
                          <span className="fh-stop-place">{[it.town, countyLabel(it.county)].filter(Boolean).join(" · ")}</span>
                          {it.hours ? <span className="fh-stop-hours"><Hours hours={it.hours} seasonEnd={it.season_end} /></span> : null}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="fh-empty">Nothing in {county} County for this one yet.</p>
                )}
              </section>
            );
          })}

          <p className="trail-close">
            Know a stand or orchard I missed? <button type="button" className="link-button fh-submit" onClick={openSubmitForm}>Submit a listing</button>
          </p>
        </div>
      </div>
      <Footer />
    </div>
  );
}

// Shared shell for the county / category / combo landing pages: render-time
// meta + JSON-LD, masthead, optional cross-link chips, and the listing cards
// rendered as real HTML text (so they're in the static source, not JS-only).
function hasTag(l, tag) {
  return Array.isArray(l.tags) && l.tags.includes(tag);
}

// Path of page `n` of a paginated county/category/combo page.
function collectionPagePath(basePath, n) {
  return n > 1 ? `${basePath}/page/${n}` : basePath;
}

// Numbered page links for a long county/category/combo page. Real <a href>s in
// the static HTML, so crawlers reach every listing without running JS.
function CollectionPager({ basePath, page, pageCount }) {
  if (pageCount <= 1) return null;
  return (
    <nav className="collection-pager" aria-label="Pages">
      {page > 1 ? <Link className="back-link" to={collectionPagePath(basePath, page - 1)}>← Previous</Link> : null}
      {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) =>
        n === page ? (
          <span key={n} className="chip chip-active" aria-current="page">{n}</span>
        ) : (
          <Link key={n} className="chip" to={collectionPagePath(basePath, n)}>{n}</Link>
        )
      )}
      {page < pageCount ? <Link className="back-link" to={collectionPagePath(basePath, page + 1)}>Next →</Link> : null}
    </nav>
  );
}

// `listings` is this page's slice; `tagged` maps each quick-filter tag to every
// matching listing across all pages, so a filter isn't limited to one page.
function ListingCollection({ basePath, total, page = 1, pageCount = 1, pageTitle, metaTitle, metaDescription, eyebrow, sub, crosslinks, listings: pageListings, tagged = {}, jsonLd, inlineNewsletter, featureModule }) {
  const [active, setActive] = useState(null);
  const tagMatches = (tag) => tagged[tag] || pageListings.filter((l) => hasTag(l, tag));
  const available = TAG_FILTERS.filter((f) => tagMatches(f.tag).length > 0);
  const current = available.find((f) => f.id === active) || null;
  const listings = current ? tagMatches(current.tag) : pageListings;
  const canonical = `${SITE_ORIGIN}${collectionPagePath(basePath, page)}`;
  const pageSuffix = page > 1 ? ` — Page ${page} of ${pageCount}` : "";
  return (
    <div className="landing-wrap">
      <PageMeta title={metaTitle.replace(/ — Hudson Valley Almanac$/, `${pageSuffix} — Hudson Valley Almanac`)} description={metaDescription} canonical={canonical} />
      {jsonLd ? (
        <Head>
          <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
        </Head>
      ) : null}
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav">
        <Link to="/" className="back-link">← Back to all resources</Link>
      </div>
      <div className="landing-article">
        <header className="landing-masthead">
          {eyebrow ? <div className="listing-page-eyebrow">{eyebrow}</div> : null}
          <h1 className="landing-title">{pageTitle}</h1>
          {sub ? <p className="landing-sub">{sub}</p> : null}
        </header>
        {crosslinks}
        {featureModule}
        {available.length > 0 ? (
          <div className="landing-crosslinks quick-filters">
            <div className="landing-crosslinks-label">Show only</div>
            <div className="chip-row">
              {available.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`chip${active === f.id ? " chip-active" : ""}`}
                  aria-pressed={active === f.id}
                  onClick={() => setActive(active === f.id ? null : f.id)}
                >
                  {f.label} <span className="chip-count">{tagMatches(f.tag).length}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="listings-header">
          <div className="listings-title">
            {current ? listings.length : total} {(current ? listings.length : total) === 1 ? "resource" : "resources"}
            {!current && pageCount > 1 ? ` · page ${page} of ${pageCount}` : ""}
          </div>
        </div>
        {listings.length === 0 ? (
          <div className="no-results">Nothing listed here yet.</div>
        ) : (
          <ResultsGrid listings={listings} />
        )}
        {current ? null : <CollectionPager basePath={basePath} page={page} pageCount={pageCount} />}
        {inlineNewsletter}
      </div>
      <Footer />
    </div>
  );
}

function CountyPage() {
  const data = useLoaderData();
  if (!data) return <NotFoundPage />;
  const basePath = `/county/${data.slug}`;
  const metaTitle = `Farms, Makers & Markets in ${data.county} County — Hudson Valley Almanac`;
  const metaDescription = `Browse ${data.total} local farms, makers, markets, and producers across ${data.county} County in the Hudson Valley.`;
  const crosslinks = data.categories.length ? (
    <div className="landing-crosslinks">
      <div className="landing-crosslinks-label">Browse {data.county} County by category</div>
      <div className="chip-row">
        {sortCategoriesByLabel(data.categories).map((c) => (
          <Link key={c.id} className="chip" to={`/county/${data.slug}/${c.id}`}>
            <span>{c.icon} {c.label}</span> <span className="chip-count">{c.count}</span>
          </Link>
        ))}
      </div>
    </div>
  ) : null;
  const jsonLd = { "@context": "https://schema.org", "@type": "CollectionPage", name: metaTitle, url: `${SITE_ORIGIN}${collectionPagePath(basePath, data.page)}` };
  return (
    <ListingCollection
      basePath={basePath}
      total={data.total}
      page={data.page}
      pageCount={data.pageCount}
      tagged={data.tagged}
      pageTitle={`${data.county} County`}
      metaTitle={metaTitle}
      metaDescription={metaDescription}
      eyebrow="Hudson Valley Almanac · County Directory"
      sub={`${data.total} working farms, makers, markets, and producers in ${data.county} County, New York.`}
      crosslinks={crosslinks}
      listings={data.listings}
      jsonLd={jsonLd}
      featureModule={
        <>
          {booksForCounty(data.slug).length ? (
            booksForCounty(data.slug).map((b) => <BookContextCard key={b.slug} book={b} />)
          ) : RAMBLES_BOOK_COUNTIES.has(data.slug) ? <RamblesBookCard /> : null}
          {MVA_SHARED_COUNTIES.has(data.slug) ? <MohawkValleyCard county={data.county} slug={data.slug} /> : null}
        </>
      }
      inlineNewsletter={<NewsletterSignup variant="inline" source={`county:${data.slug}`} county={data.county} />}
    />
  );
}

function CategoryPage() {
  const data = useLoaderData();
  if (!data) return <NotFoundPage />;
  const basePath = `/category/${data.slug}`;
  const metaTitle = `${data.label} in the Hudson Valley — Hudson Valley Almanac`;
  const metaDescription = `Browse ${data.total} ${data.label.toLowerCase()} listings across the Hudson Valley and the adjacent Catskill highlands.`;
  const crosslinks = data.counties.length ? (
    <div className="landing-crosslinks">
      <div className="landing-crosslinks-label">Browse {data.label} by county</div>
      <div className="chip-row">
        {data.counties.map((c) => (
          <Link key={c.slug} className="chip" to={`/county/${c.slug}/${data.slug}`}>
            <span>{c.name} County</span> <span className="chip-count">{c.count}</span>
          </Link>
        ))}
      </div>
    </div>
  ) : null;
  const jsonLd = { "@context": "https://schema.org", "@type": "CollectionPage", name: metaTitle, url: `${SITE_ORIGIN}${collectionPagePath(basePath, data.page)}` };
  return (
    <ListingCollection
      basePath={basePath}
      total={data.total}
      page={data.page}
      pageCount={data.pageCount}
      tagged={data.tagged}
      pageTitle={`${data.icon} ${data.label}`}
      metaTitle={metaTitle}
      metaDescription={metaDescription}
      eyebrow="Hudson Valley Almanac · Category Directory"
      sub={`${data.total} ${data.label.toLowerCase()} across the Hudson Valley.`}
      crosslinks={crosslinks}
      listings={data.listings}
      jsonLd={jsonLd}
    />
  );
}

function ComboPage() {
  const data = useLoaderData();
  if (!data) return <NotFoundPage />;
  const basePath = `/county/${data.countySlug}/${data.categorySlug}`;
  const metaTitle = `${data.label} in ${data.county} County — Hudson Valley Almanac`;
  const metaDescription = `Browse ${data.total} ${data.label.toLowerCase()} in ${data.county} County, in the Hudson Valley.`;
  const crosslinks = (
    <div className="landing-crosslinks">
      <div className="landing-crosslinks-label">Also browse</div>
      <div className="chip-row">
        <Link className="chip" to={`/county/${data.countySlug}`}>All resources in {data.county} County</Link>
        <Link className="chip" to={`/category/${data.categorySlug}`}>All {data.label} in the Hudson Valley</Link>
      </div>
    </div>
  );
  const jsonLd = { "@context": "https://schema.org", "@type": "CollectionPage", name: metaTitle, url: `${SITE_ORIGIN}${collectionPagePath(basePath, data.page)}` };
  return (
    <ListingCollection
      basePath={basePath}
      total={data.total}
      page={data.page}
      pageCount={data.pageCount}
      tagged={data.tagged}
      pageTitle={`${data.icon} ${data.label} in ${data.county} County`}
      metaTitle={metaTitle}
      metaDescription={metaDescription}
      eyebrow="Hudson Valley Almanac · County & Category"
      sub={`${data.total} ${data.label.toLowerCase()} in ${data.county} County, New York.`}
      crosslinks={crosslinks}
      listings={data.listings}
      jsonLd={jsonLd}
    />
  );
}

function ListingPage() {
  const { slug } = useParams();
  // Prerendered listing pages arrive with their data in loader data (already in
  // the static HTML — no fetch, no spinner, no hydration mismatch). Any slug NOT
  // prerendered (the legacy /listings/:slug alias, or a listing added since the
  // last build) gets null loader data and falls back to a live Supabase fetch,
  // preserving the original behaviour exactly.
  const loaderListing = useLoaderData();
  const [fetched, setFetched] = useState(null);
  const [loading, setLoading] = useState(!loaderListing);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (loaderListing) return;
    let cancelled = false;
    async function fetchListing() {
      setLoading(true);
      setNotFound(false);
      const { data, error } = await supabase
        .from("listings")
        .select(PUBLIC_LISTING_COLUMNS)
        .eq("slug", slug)
        .eq("status", "published")
        .maybeSingle();
      if (cancelled) return;
      if (error || !data) {
        setNotFound(true);
        setFetched(null);
      } else {
        setFetched(data);
      }
      setLoading(false);
    }
    fetchListing();
    return () => { cancelled = true; };
  }, [slug, loaderListing]);

  const listing = loaderListing || fetched;

  // GA4: rich listing_view, separate from the automatic page_view
  useEffect(() => {
    if (listing) trackListingView(listing);
  }, [listing?.id]);

  const cat = listing ? getCategoryForKey(listing.category) : null;
  // Home › Category › County. The county crumb is the county×category page (the
  // category's page for this county); "More in <county>" below links the whole
  // county page. Non-geographic counties (Online, Statewide) have no page.
  const geoCounty = listing && listing.county && !NON_GEOGRAPHIC_COUNTIES.has(listing.county) ? listing.county : null;
  const crumbs = listing
    ? [
        { name: "Home", path: "/" },
        ...(cat ? [{ name: cat.label, path: `/category/${cat.id}` }] : []),
        ...(geoCounty
          ? [{ name: `${geoCounty} County`, path: cat ? `/county/${countySlug(geoCounty)}/${cat.id}` : `/county/${countySlug(geoCounty)}` }]
          : []),
      ]
    : [];

  // SEO meta + LocalBusiness JSON-LD, computed at render time so they land in the
  // static HTML for prerendered pages (via <Head> = react-helmet), and apply on
  // the client for fallback-fetched ones.
  // Only a real listing gets a canonical. A slug that resolves to nothing is a
  // dead end, not a duplicate of the homepage — see `noindex` on PageMeta below.
  const canonicalHref = listing
    ? `${SITE_ORIGIN}/listing/${listing.slug || slug}`
    : undefined;
  const metaTitle = listing
    ? `${listing.name} — Hudson Valley Almanac`
    : notFound
    ? "Listing not found — Hudson Valley Almanac"
    : "Hudson Valley Almanac";
  // Page-specific <meta name="description"> (+ matching OG/Twitter): the listing's
  // own description, trimmed to a search-snippet length.
  const metaDescription = listing ? clampDescription(listing.description, 155) : undefined;
  let jsonLd = null;
  if (listing) {
    const ldUrl = `${SITE_ORIGIN}/listing/${listing.slug || slug}`;
    jsonLd = { "@context": "https://schema.org", "@type": "LocalBusiness", name: listing.name, url: ldUrl };
    if (listing.description) jsonLd.description = listing.description;
    if (listing.website) jsonLd.sameAs = listing.website.startsWith("http") ? listing.website : "https://" + listing.website;
    if (listing.phone) jsonLd.telephone = listing.phone;
    if (listing.county) jsonLd.areaServed = `${listing.county} County, New York`;
    if (cat) jsonLd.additionalType = cat.label;
    if (listing.address || listing.town || listing.county) {
      jsonLd.address = {
        "@type": "PostalAddress",
        ...(listing.address ? { streetAddress: listing.address } : {}),
        ...(listing.town ? { addressLocality: listing.town } : {}),
        addressRegion: "NY",
        ...(zipFrom(listing.address) ? { postalCode: zipFrom(listing.address) } : {}),
        addressCountry: "US",
      };
    }
    if (listing.latitude != null && listing.longitude != null) {
      jsonLd.geo = { "@type": "GeoCoordinates", latitude: listing.latitude, longitude: listing.longitude };
    }
  }

  const breadcrumbLd = crumbs.length > 1 ? {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [...crumbs, { name: listing.name }].map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.name,
      ...(c.path ? { item: `${SITE_ORIGIN}${c.path}` } : {}),
    })),
  } : null;
  const related = listing?.related || null;

  async function handleShare() {
    if (!listing) return;
    const shareData = { title: listing.name, text: listing.description || "", url: window.location.href };
    if (navigator.share) {
      try { await navigator.share(shareData); } catch { /* user cancelled */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(window.location.href);
      alert("Link copied to clipboard");
    } catch {
      alert(window.location.href);
    }
  }

  return (
    <div className="listing-page-wrap">
      <PageMeta title={metaTitle} description={metaDescription} canonical={canonicalHref} ogType="article" noindex={notFound} />
      {jsonLd ? (
        <Head>
          <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
        </Head>
      ) : null}
      {breadcrumbLd ? (
        <Head>
          <script type="application/ld+json">{JSON.stringify(breadcrumbLd)}</script>
        </Head>
      ) : null}
      <div className="topbar">{TOPBAR_TEXT}</div>
      <div className="listing-page-nav" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        {crumbs.length > 1 ? (
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <ol>
              {crumbs.map((c) => <li key={c.path}><Link to={c.path}>{c.name}</Link></li>)}
            </ol>
          </nav>
        ) : (
          <Link to="/" className="back-link">← Back to all resources</Link>
        )}
        {listing && (
          <div className="listing-page-actions">
            <TripButton id={listing.id} name={listing.name} className="listing-trip" />
            <SavedButton id={listing.id} name={listing.name} withText className="listing-save" />
            <button className="share-btn" onClick={handleShare}>Share</button>
          </div>
        )}
      </div>
      <div className="listing-page-article">
        {loading ? (
          <div className="loading"><div className="spinner" /><div className="loading-text">Loading listing</div></div>
        ) : notFound || !listing ? (
          <div style={{ background: "#F5F6F0", border: "2px solid #1C3A5E", padding: 40, textAlign: "center" }}>
            <div style={{ fontFamily: "'Libre Baskerville',serif", fontSize: 24, fontWeight: 700, marginBottom: 8 }}>Listing not found</div>
            <p style={{ color: "#4A6472", fontStyle: "italic", marginBottom: 24 }}>We couldn't find a resource at this address.</p>
            <Link to="/" className="btn-primary" style={{ display: "inline-block", textDecoration: "none" }}>Browse all resources</Link>
          </div>
        ) : (
          <>
            <div className="listing-page-masthead">
              {listing.paid_featured ? <FeaturedBadge /> : null}
              <h1 className="listing-page-title">{listing.name}</h1>
              <div className="listing-page-sub">
                {cat ? `${cat.icon} ${cat.label} - ` : ""}
                {listing.town}{listing.county ? `, ${listing.county} County` : ""}
                {listing.established ? ` - Est. ${listing.established}` : ""}
              </div>
              {(listing.tags || []).length > 0 && (
                <div className="tag-row" style={{ marginTop: 14 }}>
                  {(listing.tags || []).map((t) => (
                    <span key={t} style={{ fontFamily: "'DM Mono',monospace", fontSize: 10, padding: "3px 7px", border: "1px solid rgba(196,134,45,0.5)", color: "#C4862D", letterSpacing: "0.08em", textTransform: "uppercase" }}>{t}</span>
                  ))}
                </div>
              )}
            </div>
            <div className="listing-page-body">
              {listing.description && <p className="modal-desc">{linkifyDescription(listing.description)}</p>}
              {listing.verified_at && !listing.last_verified ? (
                <p className="verified-note">Details last verified {formatVerified(listing.verified_at)}. Hours and offerings change, so call ahead.</p>
              ) : null}
              {listing.last_verified ? (
                <p className="last-verified">Verified {formatVerified(listing.last_verified)}</p>
              ) : null}
              {booksForListing(listing).map((b) => (
                <p key={b.slug} className="related-guide">
                  Related guide: <Link to={`/books#${b.slug}`}><em>{b.title}</em></Link>{b.subtitle ? ` — ${b.subtitle}` : ""}
                </p>
              ))}
              <div className="modal-info-grid">
                {(listing.address || listing.on_map) && (
                  <div className="modal-field">
                    <label>{listing.address ? "Address" : "Location"}</label>
                    {listing.address
                      ? <span><a href={"https://maps.google.com/?q=" + encodeURIComponent(listing.address)} target="_blank" rel="noreferrer" style={{color:"inherit",textDecoration:"none"}}>{listing.address}</a></span>
                      : <span>{[listing.town, listing.county ? `${listing.county} County` : null].filter(Boolean).join(", ")}</span>}
                    {/* Only listings /map can show (coordinates in the map snapshot). */}
                    {listing.on_map && (
                      <Link className="see-on-map" to={`/map?listing=${encodeURIComponent(listing.slug)}`}>🗺️ See on map</Link>
                    )}
                  </div>
                )}
                {listing.phone && (
                  <div className="modal-field">
                    <label>Phone</label>
                    <span>
                      <a href={`tel:${listing.phone.replace(/[^\d+]/g, '')}`} onClick={() => trackContactClick(listing, "phone")} style={{color: "#C4862D", textDecoration: "none", fontFamily: "'DM Mono', monospace", fontSize: 11}}>
                        {listing.phone}
                      </a>
                    </span>
                  </div>
                )}
                {listing.hours && <div className="modal-field"><label>Hours</label><span><Hours hours={listing.hours} seasonEnd={listing.season_end} /></span></div>}
                {cat && <div className="modal-field"><label>Category</label><span>{cat.label}</span></div>}
                {listing.website && (
                  <div className="modal-field" style={{ gridColumn: "1 / -1" }}>
                    <label>Website</label>
                    <a href={listing.website.startsWith("http") ? listing.website : "https://" + listing.website} onClick={() => trackOutboundListingClick(listing)} target="_blank" rel="noreferrer">
                      {listing.website}
                    </a>
                  </div>
                )}
              </div>
              <UpdateListingBox listing={listing} />
              {related?.county ? (
                <section className="related-block" aria-labelledby="related-county">
                  <h2 id="related-county">More in <Link to={`/county/${related.county.slug}`}>{related.county.name} County</Link></h2>
                  <RelatedList items={related.county.items} />
                </section>
              ) : null}
              {related?.category ? (
                <section className="related-block" aria-labelledby="related-category">
                  <h2 id="related-category">More in <Link to={`/category/${related.category.id}`}>{related.category.label}</Link></h2>
                  <RelatedList items={related.category.items} />
                </section>
              ) : null}
            </div>
          </>
        )}
      </div>
      <Footer />
    </div>
  );
}

// Links to related listings (from the listing page's build-time loader data).
function RelatedList({ items }) {
  return (
    <ul className="related-list">
      {items.map((l) => (
        <li key={l.slug}>
          <Link to={`/listing/${l.slug}`}>{l.name}</Link>
          {l.town ? <span className="related-town"> · {l.town}</span> : null}
        </li>
      ))}
    </ul>
  );
}

// "Last verified" dates are stored as plain dates (YYYY-MM-DD); show month + year.
function formatVerified(d) {
  const [y, m] = String(d).split("-").map(Number);
  if (!y || !m) return String(d);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${months[m - 1]} ${y}`;
}

function zipFrom(address) {
  const m = String(address || "").match(/\bNY\s+(\d{5})\b/);
  return m ? m[1] : null;
}

// Owner/claim box on each listing page. Sends an update or claim request to
// public.listing_update_requests (insert-only for the public), with email as a
// fallback.
function UpdateListingBox({ listing }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ requester_name: "", requester_email: "", relationship: "owner", message: "" });
  const [state, setState] = useState("idle"); // idle | sending | sent | error
  async function send() {
    if (!form.message.trim() || !form.requester_email.trim()) return;
    setState("sending");
    try {
      const { error } = await supabase.from("listing_update_requests").insert([{
        listing_id: listing.id ?? null,
        listing_name: listing.name,
        requester_name: form.requester_name.trim() || null,
        requester_email: form.requester_email.trim(),
        relationship: form.relationship,
        message: form.message.trim(),
        status: "new",
      }]);
      if (error) throw error;
      trackEvent("listing_update_request", { listing: listing.slug || listing.name, relationship: form.relationship });
      setState("sent");
    } catch (err) {
      setState("error");
    }
  }
  return (
    <div className="claim-box">
      <p>Own or manage <strong>{listing.name}</strong>? Claim this listing or send us corrections to your hours, description, phone, or anything else. Updates are usually made within a few days.</p>
      {state === "sent" ? (
        <p><strong>Thanks! We got it.</strong> We'll review your update and email you if we have questions.</p>
      ) : open ? (
        <div className="update-form">
          <select value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })} aria-label="Your connection to this listing">
            <option value="owner">I own or manage this business</option>
            <option value="customer">I'm a customer with a correction</option>
            <option value="closed">This business has closed</option>
          </select>
          <input placeholder="Your name" value={form.requester_name} onChange={(e) => setForm({ ...form, requester_name: e.target.value })} autoComplete="name" />
          <input type="email" placeholder="Your email (not published)" value={form.requester_email} onChange={(e) => setForm({ ...form, requester_email: e.target.value })} autoComplete="email" />
          <textarea placeholder="What should we change?" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          <button className="btn-primary" onClick={send} disabled={state === "sending" || !form.message.trim() || !form.requester_email.trim()}>
            {state === "sending" ? "Sending" : "Send update"}
          </button>
          {state === "error" ? (
            <p>Something went wrong. Please email <a href={`mailto:${CONTACT_EMAIL}?subject=Update My Listing - ${listing.name}`}>{CONTACT_EMAIL}</a> instead.</p>
          ) : null}
        </div>
      ) : (
        <button className="btn-primary" onClick={() => { setOpen(true); trackContactClick(listing, "update_form"); }}>Claim or update this listing</button>
      )}
    </div>
  );
}

function SubmitForm({ onClose }) {
  const [form, setForm] = useState({ name: "", category: "", town: "", county: "", description: "", tags: "", phone: "", hours: "", address: "", website: "", established: "", submitter_name: "", submitter_email: "" });
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Spam checks (see src/utils/submit-listing.js): a hidden honeypot field,
  // the time the form rendered, and a guard against a second in-flight insert.
  const [honeypot, setHoneypot] = useState("");
  const renderedAt = useRef(Date.now());
  const inFlight = useRef(false);
  const modalRef = useRef(null);

  // Modal a11y: close on Escape and move focus into the dialog on open so
  // keyboard users aren't left behind the overlay.
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    modalRef.current?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function handleSubmit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    try {
      const outcome = await submitListing(supabase, form, { honeypot, renderedAt: renderedAt.current });
      if (outcome.result === "invalid") alert(outcome.message);
      else if (outcome.result === "submitted") setSubmitted(true);
    } catch (err) {
      alert("Submission failed. Please try again.");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Request a free listing" tabIndex={-1} ref={modalRef} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <button className="modal-close" aria-label="Close" onClick={onClose}>X</button>
          <div style={{ fontFamily: "'Libre Baskerville',serif", fontSize: 22, fontWeight: 700, color: "#EFF0E8" }}>Request a Free Listing</div>
          <div style={{ fontSize: 13, color: "rgba(239,240,232,0.6)", marginTop: 6 }}>Listings are free. Every submission is checked before it goes live.</div>
        </div>
        <div className="modal-body">
          {submitted ? (
            <div style={{ textAlign: "center", padding: "40px 0" }}>
              <div style={{ fontSize: 40, marginBottom: 16, color: "#C4862D" }}>✦</div>
              <p style={{ fontFamily: "'Libre Baskerville',serif", fontSize: 18, lineHeight: 1.5, color: "#1A2B3C" }}>Thanks! Every listing is checked before it goes live, and most appear by the next morning.</p>
              <button className="btn-primary" style={{ marginTop: 24 }} onClick={onClose}>Close</button>
            </div>
          ) : (
            <div className="submit-form">
              <label>Business Name</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={FIELD_MAX_LENGTHS.name} placeholder="Your business name" />
              <label>Category</label>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                <option value="">Select a category</option>
                {/* Submit the tile's primary DB category value (== id for normal
                    tiles; the first real key for a multi-key tile) so a new
                    pending listing lands on a real, tiled category. */}
                {sortCategoriesByLabel(categories).map((c) => <option key={c.id} value={categoryKeys(c)[0]}>{c.label}</option>)}
              </select>
              <div className="form-row">
                <div><label>Town</label><input value={form.town} onChange={(e) => setForm({ ...form, town: e.target.value })} maxLength={FIELD_MAX_LENGTHS.town} placeholder="e.g. Cooperstown" /></div>
                <div><label>County</label><input value={form.county} onChange={(e) => setForm({ ...form, county: e.target.value })} maxLength={FIELD_MAX_LENGTHS.county} placeholder="e.g. Otsego" /></div>
              </div>
              <label>Description</label>
              <textarea rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={FIELD_MAX_LENGTHS.description} placeholder="Tell people what you offer" />
              <label>Tags (comma separated)</label>
              <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} maxLength={FIELD_MAX_LENGTHS.tags} placeholder="e.g. Bulk Grain, Chick Days, Fencing" />
              <div className="form-row">
                <div><label>Phone</label><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={FIELD_MAX_LENGTHS.phone} placeholder="(315) 555-0000" /></div>
                <div><label>Year Established</label><input value={form.established} onChange={(e) => setForm({ ...form, established: e.target.value })} maxLength={FIELD_MAX_LENGTHS.established} placeholder="e.g. 1987" /></div>
              </div>
              <label>Address</label>
              <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} maxLength={FIELD_MAX_LENGTHS.address} placeholder="Street address" />
              <label>Website</label>
              <input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} maxLength={FIELD_MAX_LENGTHS.website} placeholder="https://example.com" />
              <label>Hours</label>
              <input value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} maxLength={FIELD_MAX_LENGTHS.hours} placeholder="e.g. Mon-Sat 8am-6pm" />
              {/* Honeypot: hidden from people and screen readers, so only bots
                  fill it. A filled one shows the thank-you without inserting. */}
              <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", top: "auto", width: 1, height: 1, overflow: "hidden" }}>
                <label htmlFor="submit-listing-reference">Leave this field empty</label>
                <input id="submit-listing-reference" name="listing_reference" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} />
              </div>
              <div className="form-row">
                <div><label>Your name</label><input value={form.submitter_name} onChange={(e) => setForm({ ...form, submitter_name: e.target.value })} maxLength={FIELD_MAX_LENGTHS.submitter_name} autoComplete="name" /></div>
                <div><label>Your email (not published)</label><input type="email" value={form.submitter_email} onChange={(e) => setForm({ ...form, submitter_email: e.target.value })} maxLength={FIELD_MAX_LENGTHS.submitter_email} autoComplete="email" /></div>
              </div>
              <button className="btn-primary" style={{ width: "100%", padding: "14px", fontSize: 13, marginTop: 8 }} onClick={handleSubmit} disabled={submitting}>
                {submitting ? "Submitting" : "Submit Listing for Review"}
              </button>
              <p style={{ fontSize: 13, color: "#4A6472", textAlign: "center", marginTop: 12 }}>
                <a href={`mailto:${CONTACT_EMAIL}?subject=Add My Business to Hudson Valley Almanac`} style={{ color: "#1C3A5E" }}>or email us</a>
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function AdminPage() {
  // Auth is handled by Supabase Auth (passwordless email OTP). The database
  // grants admin rights via the is_admin() RLS check, which is true when the
  // signed-in user's email is present in the public.admins table — so simply
  // being signed in is not enough; the email must be an allow-listed admin.
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(null); // null = still checking
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState("email"); // "email" | "code"
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [authError, setAuthError] = useState("");

  const [listings, setListings] = useState([]);
  const [tab, setTab] = useState("pending");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  // Result of the last action: { kind: "success" | "error", text }.
  const [notice, setNotice] = useState(null);
  // Destructive action awaiting confirmation: { listing, action }, where
  // action is "close" | "duplicate" | "delete".
  const [confirming, setConfirming] = useState(null);
  const [confirmText, setConfirmText] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [busy, setBusy] = useState(false);

  // Restore any existing session and subscribe to auth changes.
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Once signed in, confirm admin status (server-side) and load listings.
  useEffect(() => {
    if (!session) { setIsAdmin(null); return; }
    let cancelled = false;
    (async () => {
      // is_admin() is the source of truth. If the RPC isn't callable (e.g.
      // EXECUTE was revoked), fall back to optimistic — RLS still guards writes.
      let admin = true;
      const { data, error } = await supabase.rpc("is_admin");
      if (!error && typeof data === "boolean") admin = data;
      if (cancelled) return;
      setIsAdmin(admin);
      if (admin) fetchAll();
    })();
    return () => { cancelled = true; };
  }, [session]);

  async function sendCode() {
    const addr = email.trim();
    if (!addr) return;
    setSending(true);
    setAuthError("");
    const { error } = await supabase.auth.signInWithOtp({ email: addr });
    setSending(false);
    if (error) setAuthError(error.message);
    else setStep("code");
  }

  async function verifyCode() {
    const token = code.trim();
    if (!token) return;
    setVerifying(true);
    setAuthError("");
    // On success onAuthStateChange fires and sets the session.
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token, type: "email" });
    setVerifying(false);
    if (error) setAuthError(error.message);
  }

  async function signOut() {
    await supabase.auth.signOut();
    setSession(null);
    setIsAdmin(null);
    setStep("email");
    setEmail("");
    setCode("");
    setListings([]);
  }

  async function fetchAll() {
    setLoading(true);
    setLoadError("");
    try {
      setListings(await fetchAdminListings(supabase));
    } catch (err) {
      console.error("Admin fetch error:", err);
      setLoadError(err.message || "Failed to load listings.");
    } finally {
      setLoading(false);
    }
  }

  // Runs one write, reports the outcome, and reloads the list on success.
  async function runAction(work, successText, failurePrefix) {
    setBusy(true);
    setNotice(null);
    try {
      const text = await work();
      setNotice({ kind: "success", text: text || successText });
      fetchAll();
      return true;
    } catch (err) {
      setNotice({ kind: "error", text: `${failurePrefix}: ${err.message || "unknown error"}` });
      return false;
    } finally {
      setBusy(false);
    }
  }

  function approve(l) {
    runAction(() => setListingStatus(supabase, l, "published"), `Approved "${l.name}". It is now published.`, `Couldn't approve "${l.name}"`);
  }

  // Escape cancels the confirmation dialog.
  useEffect(() => {
    if (!confirming) return;
    const onKey = (e) => { if (e.key === "Escape") setConfirming(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirming]);

  function askToConfirm(listing, action) {
    setConfirmText("");
    setConfirming({ listing, action });
  }

  async function confirmAction() {
    const { listing: l, action } = confirming;
    if (action === "delete" && confirmText !== "DELETE") return;
    setConfirming(null);
    if (action === "close") await runAction(() => setListingStatus(supabase, l, "closed"), `Closed "${l.name}".`, `Couldn't close "${l.name}"`);
    else if (action === "duplicate") await runAction(() => setListingStatus(supabase, l, "duplicate"), `Marked "${l.name}" as a duplicate.`, `Couldn't mark "${l.name}" as a duplicate`);
    else if (action === "reopen") await runAction(() => reopenListing(supabase, l), `Reopened "${l.name}". It is now published.`, `Couldn't reopen "${l.name}"`);
    else await runAction(() => deleteListingPermanently(supabase, l), `Permanently deleted "${l.name}".`, `Couldn't delete "${l.name}"`);
  }

  function startEdit(l) {
    setEditingId(l.id);
    setEditForm(editFormFor(l));
    setNotice(null);
  }

  async function saveEdit(l) {
    const ok = await runAction(async () => {
      const edits = await saveListingEdits(supabase, l, editForm);
      const changed = Object.keys(edits);
      return changed.length ? `Saved "${editForm.name.trim() || l.name}" (${changed.join(", ")}).` : `No changes to save for "${l.name}".`;
    }, "", `Couldn't save "${l.name}"`);
    if (ok) { setEditingId(null); setEditForm(null); }
  }

  const byStatus = Object.fromEntries(ADMIN_STATUSES.map((st) => [st, listings.filter((l) => l.status === st)]));
  const shown = byStatus[tab] || [];

  const cardWrap = (children) => (
    <div style={{ fontFamily: "'Lora',serif", background: "#EFF0E8", minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <Head>
        <title>Admin — Hudson Valley Almanac</title>
        <meta name="robots" content="noindex" />
      </Head>
      <div style={{ background: "#F5F6F0", border: "2px solid #1C3A5E", padding: 40, maxWidth: 380, width: "100%", textAlign: "center" }}>
        <div style={{ fontFamily: "'Libre Baskerville',serif", fontSize: 24, fontWeight: 700, marginBottom: 8, color: "#1A2B3C" }}>Admin Access</div>
        <div style={{ fontSize: 13, color: "#4A6472", fontStyle: "italic", marginBottom: 24 }}>Hudson Valley Almanac</div>
        {children}
        <Link to="/" style={{ display: "block", marginTop: 16, fontSize: 12, color: "#4A6472" }}>Back to site</Link>
      </div>
    </div>
  );

  const inputStyle = { width: "100%", padding: "10px 14px", fontFamily: "'Lora',serif", fontSize: 15, border: "1.5px solid #1C3A5E", background: "#EFF0E8", outline: "none", marginBottom: 14, color: "#1A2B3C" };
  const buttonStyle = { width: "100%", background: "#1C3A5E", color: "#EFF0E8", border: "none", padding: "12px", fontFamily: "'DM Mono',monospace", fontSize: 12, letterSpacing: "0.12em", textTransform: "uppercase", cursor: "pointer" };
  const errorLine = authError ? <div style={{ color: "#9B2C2C", fontSize: 13, marginBottom: 12 }}>{authError}</div> : null;

  // Still determining whether a session exists.
  if (!authReady) return cardWrap(<div style={{ color: "#4A6472", fontStyle: "italic" }}>Loading…</div>);

  // Not signed in — show the passwordless email-code flow.
  if (!session) {
    if (step === "email") return cardWrap(
      <>
        <label htmlFor="admin-email" style={{ display: "block", fontFamily: "'DM Mono',monospace", fontSize: 10, letterSpacing: "0.15em", textTransform: "uppercase", color: "#4A6472", marginBottom: 6, textAlign: "left" }}>Admin email</label>
        <input id="admin-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendCode()} placeholder="you@example.com" style={inputStyle} />
        {errorLine}
        <button onClick={sendCode} disabled={sending} style={buttonStyle}>{sending ? "Sending…" : "Send code"}</button>
      </>
    );
    return cardWrap(
      <>
        <div style={{ fontSize: 13, color: "#1A2B3C", marginBottom: 14, fontStyle: "italic" }}>Enter the 6-digit code sent to {email}.</div>
        <label htmlFor="admin-code" style={{ display: "block", fontFamily: "'DM Mono',monospace", fontSize: 10, letterSpacing: "0.15em", textTransform: "uppercase", color: "#4A6472", marginBottom: 6, textAlign: "left" }}>Verification code</label>
        <input id="admin-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && verifyCode()} placeholder="123456" style={inputStyle} />
        {errorLine}
        <button onClick={verifyCode} disabled={verifying} style={buttonStyle}>{verifying ? "Verifying…" : "Verify & sign in"}</button>
        <button onClick={() => { setStep("email"); setCode(""); setAuthError(""); }} style={{ background: "none", border: "none", color: "#4A6472", fontSize: 12, marginTop: 12, cursor: "pointer", textDecoration: "underline" }}>Use a different email</button>
      </>
    );
  }

  // Signed in but the email is not an allow-listed admin.
  if (isAdmin === false) return cardWrap(
    <>
      <div style={{ color: "#1A2B3C", fontSize: 14, marginBottom: 16 }}>Signed in as <strong>{session.user?.email}</strong>, but this account is not an administrator.</div>
      <button onClick={signOut} style={buttonStyle}>Sign out</button>
    </>
  );

  // Signed in, admin check still running.
  if (isAdmin === null) return cardWrap(<div style={{ color: "#4A6472", fontStyle: "italic" }}>Verifying access…</div>);

  return (
    <div style={{ fontFamily: "'Lora',serif", background: "#EFF0E8", minHeight: "100vh" }}>
      <Head>
        <title>Admin — Hudson Valley Almanac</title>
        <meta name="robots" content="noindex" />
      </Head>
      <style>{`* { box-sizing: border-box; margin: 0; padding: 0; }`}</style>
      <div style={{ background: "#1C3A5E", padding: "16px 24px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ fontFamily: "'Libre Baskerville',serif", color: "#EFF0E8", fontSize: 18, fontWeight: 700 }}>Hudson Valley Almanac - Admin</div>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <span style={{ color: "rgba(239,240,232,0.6)", fontSize: 12, fontFamily: "'DM Mono',monospace" }}>{session.user?.email}</span>
          <button onClick={signOut} style={{ background: "none", border: "1px solid rgba(239,240,232,0.4)", color: "rgba(239,240,232,0.8)", fontSize: 12, fontFamily: "'DM Mono',monospace", letterSpacing: "0.1em", textTransform: "uppercase", padding: "5px 12px", cursor: "pointer" }}>Sign out</button>
          <Link to="/" style={{ color: "rgba(239,240,232,0.6)", fontSize: 12, fontFamily: "'DM Mono',monospace", letterSpacing: "0.1em", textTransform: "uppercase", textDecoration: "none" }}>View Site</Link>
        </div>
      </div>
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "32px 24px" }}>
        <div style={{ display: "flex", gap: 2, marginBottom: 24, flexWrap: "wrap" }}>
          {ADMIN_STATUSES.map((t) => (
            <button key={t} onClick={() => setTab(t)} style={{ padding: "10px 20px", background: tab === t ? "#1C3A5E" : "#F5F6F0", color: tab === t ? "#EFF0E8" : "#1C3A5E", border: "1.5px solid #1C3A5E", fontFamily: "'DM Mono',monospace", fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase", cursor: "pointer" }}>
              {t} ({byStatus[t].length})
            </button>
          ))}
        </div>
        {notice && (
          <div role={notice.kind === "error" ? "alert" : "status"} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, padding: "12px 16px", marginBottom: 16, border: `1.5px solid ${notice.kind === "error" ? "#9B2C2C" : "#1C3A5E"}`, background: "#F5F6F0", color: notice.kind === "error" ? "#9B2C2C" : "#1A2B3C", fontSize: 14 }}>
            <span>{notice.text}</span>
            <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)} style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", fontSize: 14 }}>X</button>
          </div>
        )}
        {loading ? (
          <div style={{ textAlign: "center", padding: 40, color: "#4A6472", fontStyle: "italic" }}>Loading</div>
        ) : loadError ? (
          <div style={{ textAlign: "center", padding: 40, color: "#9B2C2C" }}>
            Couldn't load listings: {loadError}{" "}
            <button type="button" onClick={fetchAll} style={{ background: "none", border: "none", color: "#C4862D", textDecoration: "underline", cursor: "pointer", font: "inherit" }}>Retry</button>
          </div>
        ) : shown.length === 0 ? (
          <div style={{ textAlign: "center", padding: 40, color: "#4A6472", fontStyle: "italic" }}>No {tab} listings.</div>
        ) : shown.map((l) => (
          <div key={l.id} style={{ background: "#F5F6F0", border: "1.5px solid rgba(28,58,94,0.2)", padding: "20px 24px", marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
              <div>
                <div style={{ fontFamily: "'Libre Baskerville',serif", fontSize: 18, fontWeight: 700, marginBottom: 4, color: "#1A2B3C" }}>{l.name}</div>
                <div style={{ fontFamily: "'DM Mono',monospace", fontSize: 11, color: "#4A6472", marginBottom: 8 }}>
                  {l.category} - {l.town}, {l.county}
                  {l.phone && (
                    <> - <a href={`tel:${l.phone.replace(/[^\d+]/g, '')}`} style={{color: "#C4862D", textDecoration: "none", fontFamily: "'DM Mono', monospace", fontSize: 11}}>{l.phone}</a></>
                  )}
                </div>
                <div style={{ fontSize: 14, color: "#1A2B3C", lineHeight: 1.6 }}>{l.description}</div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 140 }}>
                {l.status === "pending" && (
                  <button onClick={() => approve(l)} disabled={busy} style={adminPrimaryButton}>Approve</button>
                )}
                <button onClick={() => (editingId === l.id ? setEditingId(null) : startEdit(l))} disabled={busy} style={adminSecondaryButton}>{editingId === l.id ? "Cancel edit" : "Edit"}</button>
                {REOPENABLE_STATUSES.includes(l.status) && (
                  <button onClick={() => askToConfirm(l, "reopen")} disabled={busy} style={adminPrimaryButton}>Reopen (publish)</button>
                )}
                {l.status !== "closed" && (
                  <button onClick={() => askToConfirm(l, "close")} disabled={busy} style={adminSecondaryButton}>Close listing</button>
                )}
                {l.status !== "duplicate" && (
                  <button onClick={() => askToConfirm(l, "duplicate")} disabled={busy} style={adminSecondaryButton}>Mark duplicate</button>
                )}
                {canDeletePermanently(l) && (
                  <button onClick={() => askToConfirm(l, "delete")} disabled={busy} style={{ ...adminSecondaryButton, color: "#9B2C2C", borderColor: "#9B2C2C" }}>Delete permanently</button>
                )}
              </div>
            </div>
            {editingId === l.id && editForm && (
              <form onSubmit={(e) => { e.preventDefault(); saveEdit(l); }} style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid rgba(28,58,94,0.2)", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "4px 16px" }}>
                {ADMIN_EDIT_FIELDS.map(({ key, label, multiline }) => (
                  <div key={key} style={multiline ? { gridColumn: "1 / -1" } : undefined}>
                    <label htmlFor={`admin-edit-${l.id}-${key}`} style={adminLabelStyle}>{label}</label>
                    {key === "category" ? (
                      <select id={`admin-edit-${l.id}-${key}`} value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })} style={adminInputStyle}>
                        {!ADMIN_CATEGORY_OPTIONS.some((o) => o.value === editForm.category) && <option value={editForm.category}>{editForm.category || "(none)"}</option>}
                        {sortCategoriesByLabel(ADMIN_CATEGORY_OPTIONS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    ) : multiline ? (
                      <textarea id={`admin-edit-${l.id}-${key}`} rows={4} value={editForm[key]} onChange={(e) => setEditForm({ ...editForm, [key]: e.target.value })} style={adminInputStyle} />
                    ) : (
                      <input id={`admin-edit-${l.id}-${key}`} value={editForm[key]} onChange={(e) => setEditForm({ ...editForm, [key]: e.target.value })} list={key === "county" ? "admin-county-options" : undefined} style={adminInputStyle} />
                    )}
                  </div>
                ))}
                <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8 }}>
                  <button type="submit" disabled={busy} style={adminPrimaryButton}>{busy ? "Saving" : "Save changes"}</button>
                  <button type="button" onClick={() => setEditingId(null)} disabled={busy} style={adminSecondaryButton}>Cancel</button>
                </div>
              </form>
            )}
          </div>
        ))}
        <datalist id="admin-county-options">
          {[...SERVED_COUNTIES, ...NON_GEOGRAPHIC_COUNTIES].map((c) => <option key={c} value={c} />)}
        </datalist>
      </div>
      {confirming && (() => {
        const copy = confirmDialogCopy(confirming.action, confirming.listing);
        return (
        <div className="modal-overlay" onClick={() => setConfirming(null)}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="admin-confirm-title" onClick={(e) => e.stopPropagation()} style={{ background: "#F5F6F0", border: "2px solid #1C3A5E", padding: 28, maxWidth: 440, width: "100%", color: "#1A2B3C" }}>
            <div id="admin-confirm-title" style={{ fontFamily: "'Libre Baskerville',serif", fontSize: 20, fontWeight: 700, marginBottom: 12 }}>
              {copy.title}
            </div>
            <div style={{ fontSize: 15, marginBottom: 4 }}><strong>{confirming.listing.name}</strong></div>
            <div style={{ fontFamily: "'DM Mono',monospace", fontSize: 12, color: "#4A6472", marginBottom: 16 }}>Current status: {confirming.listing.status}</div>
            <p style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
              {copy.body}
            </p>
            {copy.warning && (
              <p style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 16, color: "#9B2C2C" }}>{copy.warning}</p>
            )}
            {confirming.action === "delete" && (
              <>
                <label htmlFor="admin-confirm-delete" style={adminLabelStyle}>Type DELETE to confirm</label>
                <input id="admin-confirm-delete" autoComplete="off" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} style={adminInputStyle} />
              </>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button type="button" onClick={confirmAction} disabled={busy || (confirming.action === "delete" && confirmText !== "DELETE")} style={{ ...adminPrimaryButton, ...(confirming.action === "delete" ? { background: "#9B2C2C" } : null), ...(busy || (confirming.action === "delete" && confirmText !== "DELETE") ? { opacity: 0.5, cursor: "not-allowed" } : null) }}>
                {copy.button}
              </button>
              <button type="button" onClick={() => setConfirming(null)} style={adminSecondaryButton}>Cancel</button>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}

const adminPrimaryButton = { background: "#1C3A5E", color: "#EFF0E8", border: "none", padding: "8px 16px", fontFamily: "'DM Mono',monospace", fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase", cursor: "pointer" };
const adminSecondaryButton = { background: "#F5F6F0", color: "#C4862D", border: "1.5px solid #C4862D", padding: "8px 16px", fontFamily: "'DM Mono',monospace", fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase", cursor: "pointer" };
const adminLabelStyle = { display: "block", fontFamily: "'DM Mono',monospace", fontSize: 10, letterSpacing: "0.15em", textTransform: "uppercase", color: "#4A6472", margin: "8px 0 4px" };
const adminInputStyle = { width: "100%", padding: "8px 10px", fontFamily: "'Lora',serif", fontSize: 14, border: "1.5px solid #1C3A5E", background: "#EFF0E8", color: "#1A2B3C" };
const ADMIN_EDIT_FIELDS = [
  { key: "name", label: "Name" },
  { key: "category", label: "Category" },
  { key: "town", label: "Town" },
  { key: "county", label: "County" },
  { key: "address", label: "Address" },
  { key: "phone", label: "Phone" },
  { key: "website", label: "Website" },
  { key: "hours", label: "Hours" },
  { key: "tags", label: "Tags (comma separated)", multiline: false },
  { key: "description", label: "Description", multiline: true },
];
// Every real DB category value, labeled by its tile (multi-key tiles list each key).
const ADMIN_CATEGORY_OPTIONS = categories.flatMap((c) => {
  const keys = categoryKeys(c);
  return keys.map((k) => ({ value: k, label: keys.length > 1 ? `${c.label} (${k})` : c.label }));
});
