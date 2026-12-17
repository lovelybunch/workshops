// The synthetic world: fourteen invented companies and the raw observations
// a scraper or a researcher collected about them. Every name, person and
// link here is made up. Links use the reserved `.example` domain.
//
// The observations are rigged so the verifier has real work to do: a strong
// stacked account, a stale hire, a "nice to have" bullet, a dead link, a
// missing date, a pasted screenshot with no source, and firmographic proxies
// dressed up as signals.

import { dateDaysAgo } from "./env.js";
import type { SignalKindId } from "./catalog.js";

export interface Account {
  slug: string;
  name: string;
  industry: string;
  headcount: number;
  fit: "strong" | "ok" | "poor";
  domain: string;
  blurb: string;
}

export interface Observation {
  id: string;
  account: string;
  /** What the collector thinks it is. The verifier decides what it actually is. */
  claimedKind: SignalKindId | "funding-round" | "headcount-growth" | "new-office";
  /** Days before TODAY it was published, or null if nobody recorded a date. */
  daysAgo: number | null;
  sourceUrl: string | null;
  sourceType: "job-post" | "post" | "news";
  /** Who wrote it (a person for posts, the company or outlet otherwise). */
  author: string;
  text: string;
  /** Only the offline mock judge reads this: the person a careful reader would name. */
  mockPerson?: string;
}

export const ACCOUNTS: Account[] = [
  { slug: "palm-ridge-capital", name: "Palm Ridge Capital", industry: "investment management", headcount: 85, fit: "strong", domain: "palmridge.example", blurb: "Two funds, nine years of research memos, one shared drive nobody trusts." },
  { slug: "lagoon-logistics", name: "Lagoon Logistics", industry: "logistics", headcount: 640, fit: "strong", domain: "lagoonlogistics.example", blurb: "Inter-island freight with a route playbook for every depot." },
  { slug: "coral-key-advisors", name: "Coral Key Advisors", industry: "advisory", headcount: 40, fit: "strong", domain: "coralkey.example", blurb: "Strategy boutique. The best work lives in decks." },
  { slug: "mango-bay-partners", name: "Mango Bay Partners", industry: "private equity", headcount: 120, fit: "strong", domain: "mangobay.example", blurb: "Mid-size buyouts across the archipelago." },
  { slug: "driftwood-freight", name: "Driftwood Freight", industry: "logistics", headcount: 900, fit: "strong", domain: "driftwoodfreight.example", blurb: "Warehousing and cold chain." },
  { slug: "tidepool-health", name: "Tidepool Health", industry: "healthcare administration", headcount: 300, fit: "ok", domain: "tidepool.example", blurb: "Clinic networks and the paperwork behind them." },
  { slug: "reefline-insurance", name: "Reefline Insurance", industry: "insurance", headcount: 1200, fit: "strong", domain: "reefline.example", blurb: "Marine and property underwriting." },
  { slug: "saltwind-legal", name: "Saltwind Legal", industry: "legal", headcount: 60, fit: "ok", domain: "saltwind.example", blurb: "Maritime law, twenty years of matter files." },
  { slug: "hibiscus-hotels", name: "Hibiscus Hotels", industry: "hospitality", headcount: 1400, fit: "ok", domain: "hibiscushotels.example", blurb: "Thirty resorts, one revenue team." },
  { slug: "breadfruit-ventures", name: "Breadfruit Ventures", industry: "venture capital", headcount: 25, fit: "ok", domain: "breadfruit.example", blurb: "Seed fund with a fresh second fund." },
  { slug: "sandbar-energy", name: "Sandbar Energy", industry: "energy", headcount: 700, fit: "strong", domain: "sandbarenergy.example", blurb: "Solar and tidal operators with very long manuals." },
  { slug: "frangipani-foods", name: "Frangipani Foods", industry: "consumer goods", headcount: 2000, fit: "poor", domain: "frangipani.example", blurb: "Snacks. Great signal, wrong buyer for us." },
  { slug: "turtle-cove-trust", name: "Turtle Cove Trust", industry: "wealth management", headcount: 140, fit: "strong", domain: "turtlecove.example", blurb: "Family office services, very memo-driven." },
  { slug: "monsoon-maritime", name: "Monsoon Maritime", industry: "shipping", headcount: 450, fit: "strong", domain: "monsoonmaritime.example", blurb: "Bulk carriers and the charter archive to match." },
];

export const OBSERVATIONS: Observation[] = [
  {
    id: "prc-hire", account: "palm-ridge-capital", claimedKind: "leader-hired", daysAgo: 21, sourceType: "news",
    sourceUrl: "https://palmridge.example/news/welcome-head-of-data", author: "Palm Ridge Capital",
    text: "Palm Ridge Capital welcomes Ines Varela as our first Head of Data and AI. Ines joins from a reinsurance analytics team and will lead how the firm uses its research, deal memos and data across both funds.",
    mockPerson: "Ines Varela",
  },
  {
    id: "prc-post", account: "palm-ridge-capital", claimedKind: "pain-post", daysAgo: 9, sourceType: "post",
    sourceUrl: "https://social.example/posts/palmridge-albright-1182", author: "Tomas Albright, Managing Partner",
    text: "Every Monday someone on our team asks where last year's cold-chain memo lives. We have nine years of research and we still re-find it by asking around. That has to change in 2027.",
    mockPerson: "Tomas Albright",
  },
  {
    id: "ll-job", account: "lagoon-logistics", claimedKind: "leader-opening", daysAgo: 14, sourceType: "job-post",
    sourceUrl: "https://careers.lagoonlogistics.example/jobs/head-of-ai", author: "Lagoon Logistics",
    text: "Lagoon Logistics is hiring a Head of AI to build our first applied AI team. You will own our knowledge platform, from route playbooks to customer contracts, and report to the COO.",
  },
  {
    id: "ll-news", account: "lagoon-logistics", claimedKind: "ai-initiative", daysAgo: 33, sourceType: "news",
    sourceUrl: "https://news.example/2026/lagoon-logistics-assistant-pilot", author: "Island Freight Weekly",
    text: "Lagoon Logistics launched a pilot of an internal AI assistant for its dispatch teams this quarter, starting with three depots.",
  },
  {
    id: "cka-post", account: "coral-key-advisors", claimedKind: "pain-post", daysAgo: 4, sourceType: "post",
    sourceUrl: "https://social.example/posts/coralkey-ruiz-0412", author: "Ana Ruiz-Takahashi, Founding Partner",
    text: "Our best client work is buried in old decks. New associates spend their first month learning who to ask instead of doing the work.",
    mockPerson: "Ana Ruiz-Takahashi",
  },
  {
    id: "mbp-hire", account: "mango-bay-partners", claimedKind: "leader-hired", daysAgo: 95, sourceType: "news",
    sourceUrl: "https://mangobay.example/news/kofi-mensah-lund", author: "Mango Bay Partners",
    text: "Mango Bay Partners has appointed Kofi Mensah-Lund as Head of Data, effective immediately.",
    mockPerson: "Kofi Mensah-Lund",
  },
  {
    id: "df-job", account: "driftwood-freight", claimedKind: "leader-opening", daysAgo: 10, sourceType: "job-post",
    sourceUrl: "https://careers.driftwoodfreight.example/jobs/senior-data-engineer", author: "Driftwood Freight",
    text: "Driftwood Freight is hiring a Senior Data Engineer to maintain our warehouse pipelines.\nNice to have: experience partnering with a Head of AI or an analytics lead.",
  },
  {
    id: "th-hire", account: "tidepool-health", claimedKind: "leader-hired", daysAgo: 40, sourceType: "news",
    sourceUrl: "https://news.example/2026/tidepool-names-head-of-ai", author: "Clinic Ops Daily",
    text: "Tidepool Health named Priya Castellanos its Head of AI, a new role reporting to the CEO.",
    mockPerson: "Priya Castellanos",
  },
  {
    id: "ri-growth", account: "reefline-insurance", claimedKind: "headcount-growth", daysAgo: 12, sourceType: "news",
    sourceUrl: "https://news.example/2026/reefline-growth", author: "Harbour Business Journal",
    text: "Reefline Insurance grew headcount 40% this year and opened a second claims hub.",
  },
  {
    id: "ri-ai", account: "reefline-insurance", claimedKind: "ai-initiative", daysAgo: 20, sourceType: "news",
    sourceUrl: "https://reefline.example/press/underwriting-assistant", author: "Reefline Insurance",
    text: "Reefline Insurance is rolling out an AI assistant programme to 300 underwriters in January.",
  },
  {
    id: "sl-job", account: "saltwind-legal", claimedKind: "leader-opening", daysAgo: 6, sourceType: "job-post",
    sourceUrl: "https://saltwind.example/careers/head-of-data", author: "Saltwind Legal",
    text: "Saltwind Legal is looking for a Head of Data to own our matter archive and knowledge systems. This is a new position.",
  },
  {
    id: "hh-post", account: "hibiscus-hotels", claimedKind: "pain-post", daysAgo: 8, sourceType: "post",
    sourceUrl: "https://social.example/posts/hibiscus-ops-2291", author: "Lea Moana, VP Revenue",
    text: "Our revenue team cannot find the last three years of pricing decisions without a scavenger hunt.",
    mockPerson: "Lea Moana",
  },
  {
    id: "bv-fund", account: "breadfruit-ventures", claimedKind: "funding-round", daysAgo: 15, sourceType: "news",
    sourceUrl: "https://news.example/2026/breadfruit-fund-two", author: "Seed Tide",
    text: "Breadfruit Ventures closed a $60M second fund.",
  },
  {
    id: "se-hire", account: "sandbar-energy", claimedKind: "leader-hired", daysAgo: 52, sourceType: "news",
    sourceUrl: "https://sandbarenergy.example/news/head-of-ai-and-data", author: "Sandbar Energy",
    text: "Sandbar Energy appointed Mele Fonoti as Head of AI and Data in October.",
    mockPerson: "Mele Fonoti",
  },
  {
    id: "se-ai", account: "sandbar-energy", claimedKind: "ai-initiative", daysAgo: 70, sourceType: "news",
    sourceUrl: "https://news.example/2026/sandbar-manuals-pilot", author: "Grid & Tide",
    text: "Sandbar Energy launched an internal AI pilot for its field engineering manuals.",
  },
  {
    id: "ff-hire", account: "frangipani-foods", claimedKind: "leader-hired", daysAgo: 18, sourceType: "news",
    sourceUrl: "https://frangipani.example/news/jonah-whitfield", author: "Frangipani Foods",
    text: "Frangipani Foods welcomes Jonah Whitfield as Head of Data.",
    mockPerson: "Jonah Whitfield",
  },
  {
    id: "tct-post", account: "turtle-cove-trust", claimedKind: "pain-post", daysAgo: 11, sourceType: "post",
    sourceUrl: null, author: "Rafael Oduya, Partner",
    text: "I still can't find the last memo we wrote on a client without asking three people.",
    mockPerson: "Rafael Oduya",
  },
  {
    id: "tct-ai", account: "turtle-cove-trust", claimedKind: "ai-initiative", daysAgo: 25, sourceType: "news",
    sourceUrl: "https://turtlecove.example/news/reporting-pilot", author: "Turtle Cove Trust",
    text: "Turtle Cove Trust launched an AI pilot for client reporting.",
  },
  {
    id: "mm-hire", account: "monsoon-maritime", claimedKind: "leader-hired", daysAgo: null, sourceType: "news",
    sourceUrl: "https://news.example/2026/monsoon-maritime-head-of-data", author: "Bulk Carrier Review",
    text: "Monsoon Maritime has hired Sefa Lindqvist as Head of Data.",
    mockPerson: "Sefa Lindqvist",
  },
];

/**
 * What a link check found when the observation was collected. In production
 * you would fetch each URL (HEAD, then GET on a 405) at verification time.
 * Offline, this table stands in for the web: every link is live except one.
 */
export const LINK_STATUS: Record<string, number> = Object.fromEntries(
  OBSERVATIONS.filter((o) => o.sourceUrl).map((o) => [o.sourceUrl!, o.id === "hh-post" ? 404 : 200]),
);

export function observedAt(o: Observation): string | null {
  return o.daysAgo === null ? null : dateDaysAgo(o.daysAgo);
}

export function accountBySlug(slug: string): Account {
  const a = ACCOUNTS.find((x) => x.slug === slug);
  if (!a) throw new Error(`Unknown account ${slug}`);
  return a;
}
