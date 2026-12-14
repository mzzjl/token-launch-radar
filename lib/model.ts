// Launch Radar model: which protocols record no token yet, what a launch
// would be worth if it happened on today's record, and how to farm each one.
//
// The value claim is built only from the snapshot's own figures:
//   implied = TVL x peer multiple x momentum x seasoning x reach x odds
// - peer multiple: median market-cap/TVL of same-category protocols whose
//   token already trades in this snapshot (shrunk toward the global median
//   when a category has few traded peers, winsorised so one outlier cannot
//   set the price). Traded protocols calibrate the model; they are never
//   ranked on the board.
// - momentum: the seven-day TVL change, damped, because one hot week is not
//   a valuation.
// - seasoning: how long the protocol has run with no token recorded. A long
//   pre-token record is a deeper user base to distribute to, with
//   diminishing returns.
// - reach: chains it already runs on; each extra chain is distribution a
//   launch inherits for free.
// - odds: a category prior for whether this kind of protocol issues a token
//   at all. A risk curator allocating other people's vaults and a DEX are
//   both "pre-token" on paper; only one of them usually launches. This is
//   the model's stated judgement, printed on the dashboard, not hidden.
// - size dampening: above $300M TVL the effective base grows at the 3/4
//   power, because the tenth billion of other people's deposits is not
//   worth what the first hundred million of users is.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface Row {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  watchlist: boolean;
  multiple: number;
  momentum: number;
  seasoning: number;
  reach: number;
  odds: number;
  signal: number;
  tier: string;
}

const WRAPPED_CATEGORIES = new Set([
  "Bridge", "Canonical Bridge", "Cross Chain Bridge", "Liquid Staking",
  "Liquid Restaking", "Restaked BTC", "CEX",
]);

// Category prior: how often this kind of protocol ends up issuing its own
// token. Crypto-native venues that need incentives score 1; allocators of
// other people's money and real-world-asset wrappers score low because the
// equity, not a token, is usually the product.
const TOKEN_ODDS: Record<string, number> = {
  "Dexs": 1.0, "Derivatives": 1.0, "Lending": 0.95, "Yield": 0.95,
  "Yield Aggregator": 0.9, "CDP": 0.9, "Basis Trading": 0.9,
  "Prediction Market": 1.0, "Options": 0.95, "Perpetuals": 1.0,
  "Restaking": 0.9, "Collateral Markets": 0.9, "Liquidity Manager": 0.85,
  "Staking Pool": 0.7, "Chain": 0.8, "Payments": 0.65, "Insurance": 0.6,
  "Governance Incentives": 0.85, "Onchain Capital Allocator": 0.4,
  "Stablecoin Wrapper": 0.5, "RWA": 0.25, "Risk Curators": 0.15,
  "CeDeFi": 0.15, "NFT Marketplace": 0.8, "Gaming": 0.85, "Social": 0.9,
};

const BOARD_SIZE = 220;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error("snapshot is missing protocols/watchlist");
  }
  return raw;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Median mcap/TVL of already-traded peers, per category and globally. */
export function peerMultiples(protocols: Protocol[]): {
  global: number;
  byCategory: Map<string, { multiple: number; peers: number }>;
} {
  const traded = protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const ratio = (p: Protocol) => clamp(p.mcap_usd! / p.tvl_usd, 0.01, 4);
  const global = median(traded.map(ratio));
  const groups = new Map<string, number[]>();
  for (const p of traded) {
    const key = p.category ?? "Uncategorised";
    const list = groups.get(key) ?? [];
    list.push(ratio(p));
    groups.set(key, list);
  }
  const byCategory = new Map<string, { multiple: number; peers: number }>();
  for (const [category, ratios] of groups) {
    // Shrink thin categories toward the global median: 6 phantom peers.
    const weight = ratios.length / (ratios.length + 6);
    const multiple = weight * median(ratios) + (1 - weight) * global;
    byCategory.set(category, { multiple, peers: ratios.length });
  }
  return { global, byCategory };
}

/** A protocol the radar ranks: records no token, not a wrapped product. */
export function isPreToken(p: Protocol): boolean {
  if (p.gecko_id !== null || p.symbol !== null) return false;
  if (p.category !== null && WRAPPED_CATEGORIES.has(p.category)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  // A version-marked deployment (… V2, … 2.0) belongs to a parent whose
  // token usually already trades; the launch, if any, was the parent's.
  if (/\s(v\d+(\.\d+)?|\d+\.0)$/i.test(p.name)) return false;
  if (/^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i.test(p.name)) {
    return false;
  }
  return p.tvl_usd > 0;
}

function yearsListed(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const days = (Date.parse(asOf) - Date.parse(p.listed_at)) / 86_400_000;
  return Number.isFinite(days) ? Math.max(0, days / 365.25) : null;
}

/** 0-100 signal strength: size, momentum, seasoning and reach, blended. */
function signalScore(p: Protocol, years: number | null): number {
  const size = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 6.7) / 2.6, 0, 1);
  const momentum = p.change_7d === null ? 0.45
    : clamp(0.5 + p.change_7d / 60, 0, 1);
  const seasoned = years === null ? 0.4 : clamp(years / 3, 0, 1);
  const reach = clamp(p.chains.length / 6, 0, 1);
  return Math.round(100 * (0.42 * size + 0.24 * momentum + 0.2 * seasoned + 0.14 * reach));
}

function tierOf(rank: number, watchlist: boolean): string {
  if (rank <= 10) return "S";
  if (rank <= 40) return "A";
  if (watchlist || rank <= 100) return "B";
  return "C";
}

/** Suggested working capital by size: enough to matter, capped sanely. */
function stakeFor(tvl: number): string {
  if (tvl >= 1e9) return "$5,000-$20,000";
  if (tvl >= 2.5e8) return "$2,000-$8,000";
  if (tvl >= 5e7) return "$750-$3,000";
  if (tvl >= 1.5e7) return "$300-$1,200";
  return "$100-$500";
}

const CATEGORY_PLAYS: Record<string, string[]> = {
  "Dexs": [
    "Provide liquidity in two or three of its deepest pools rather than one thin pair; depth is what points programs measure.",
    "Swap weekly in both directions with varied sizes so the wallet reads as a user, not a single deposit.",
  ],
  "Lending": [
    "Supply a blue-chip asset, borrow 30-50% against it, and keep the position open; both sides of the book usually count.",
    "Loop once only if rates stay sane, and set a health-factor alert before you walk away.",
  ],
  "Derivatives": [
    "Open small, real positions weekly and close them; volume and open-interest days are the usual scoring inputs.",
    "Keep margin modest and never farm with leverage you would not trade with anyway.",
  ],
  "Yield": [
    "Deposit into its flagship vault and leave it for full epochs; snapshot-style rewards punish in-and-out capital.",
    "Claim and restake any interim rewards in the same wallet to build a visible history.",
  ],
  "Risk Curators": [
    "Deposit into a vault this curator manages on a lending market; the curator's own token, if any, would reward vault depositors first.",
    "Spread across two vaults the curator runs and hold through at least one full rate cycle (about 30 days).",
  ],
  "RWA": [
    "Complete KYC early if the product requires it; eligibility queues are where late farmers get filtered out.",
    "Hold the issued asset in the wallet that bought it, and reinvest distributions instead of withdrawing them.",
  ],
  "CDP": [
    "Mint the stablecoin against collateral and use it somewhere on-chain; minted-and-idle supply rarely earns credit.",
    "Keep collateral ratio comfortably above liquidation and top up on red days rather than closing.",
  ],
  "Basis Trading": [
    "Deposit into the delta-neutral vault and stay through a funding-rate flip; duration is the metric that separates farmers.",
    "Add a second, smaller deposit a month later so the account shows a pattern, not a single timestamp.",
  ],
  "Onchain Capital Allocator": [
    "Deposit into its main vault and let the allocator route you; moving between its strategies resets most streak counters.",
    "Hold at least 60-90 days, since allocator points typically weight time-weighted balance.",
  ],
  "Restaking": [
    "Restake through its operator set and delegate rather than leaving the position undelegated.",
    "Keep the same withdrawal address for the whole campaign; changing it splits your history.",
  ],
  "Chain": [
    "Bridge a working balance in and use three native apps weekly; chains reward breadth of activity over one big transfer.",
    "Deploy nothing you cannot afford to leave: keep gas for 20+ transactions on the chain.",
  ],
  "Payments": [
    "Make real, varied payments weekly; payment networks score distinct counterparties and repeat use.",
    "Keep a small standing balance so the account never reads as pass-through.",
  ],
  "Prediction Market": [
    "Trade both sides of liquid markets weekly with real size; volume, distinct markets and win/loss history are the usual scoring inputs.",
    "Provide limit-order liquidity near the mid on headline markets and leave it resting; maker depth is rarer and weighted higher than taker flow.",
  ],
  "Collateral Markets": [
    "Post collateral and borrow against it, keeping the position open through a full market swing; both legs usually earn credit.",
    "Use the borrowed asset inside the same ecosystem rather than withdrawing it, so the wallet shows a closed loop.",
  ],
  "Yield Aggregator": [
    "Deposit into its largest strategy vault and auto-compound; aggregators score time-weighted balance above all.",
    "Avoid hopping between its vaults for marginal APY, which resets most streak and loyalty counters.",
  ],
  "Insurance": [
    "Buy cover on a position you actually hold, or underwrite a small pool; both sides of an insurance market are usually scored.",
    "Renew at least once instead of letting the first policy lapse, to show repeat rather than one-off use.",
  ],
  "Liquidity Manager": [
    "Deposit into a managed concentrated-liquidity vault and let it rebalance; withdrawing to chase ranges resets your tenure.",
    "Pick a pair with steady volume over a hype pair, so fees cover gas while the position seasons.",
  ],
};

function farmSteps(p: Protocol, odds: number): string[] {
  const category = p.category ?? "Uncategorised";
  const chain = p.chains[0] ?? "its home chain";
  const stake = stakeFor(p.tvl_usd);
  const plays = CATEGORY_PLAYS[category] ?? [
    `Use the core product on ${chain} the way a real customer would, weekly, with varied amounts.`,
    "Prefer the flagship pool or vault over side campaigns; core usage is what retroactive distributions weight.",
  ];
  const steps = [
    `Fund one fresh wallet on ${chain} with ${stake} of working capital plus gas for roughly 30 transactions; one wallet, used consistently, beats five thin ones.`,
    ...plays,
    "Stay for 8-12 weeks minimum and touch the protocol at least once a week; most points systems weight duration and streaks over raw size.",
    odds < 0.5
      ? "Size this as a cheap option, not a conviction bet: this category often never issues a token, so only capital that earns its own yield belongs here."
      : "Screenshot your dashboard monthly and keep the wallet's history clean; if a claim ever opens, eligibility is usually a snapshot you cannot redo.",
  ];
  return steps.map((s) => (s.length > 600 ? s.slice(0, 597) + "..." : s));
}

export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  universe: number;
  pre_token: number;
  traded: number;
  watchlist_size: number;
  global_multiple: number;
  rows: Row[];
  benchmarks: { category: string; multiple: number; peers: number }[];
  launched: { name: string; category: string; mcap_usd: number; tvl_usd: number }[];
}

export function buildRadar(snapshot: Snapshot): { board: Row[]; radar: Radar } {
  const { global, byCategory } = peerMultiples(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const candidates = snapshot.protocols.filter(isPreToken);

  const scored = candidates.map((p) => {
    const category = p.category ?? "Uncategorised";
    const multiple = byCategory.get(category)?.multiple ?? global;
    const momentum = p.change_7d === null ? 0.95
      : clamp(1 + (p.change_7d / 100) * 0.6, 0.55, 1.6);
    const years = yearsListed(p, snapshot.as_of);
    const seasoning = years === null ? 0.9
      : 0.75 + 0.45 * (1 - Math.exp(-years / 1.5));
    const reach = 1 + 0.03 * Math.min(Math.max(p.chains.length - 1, 0), 6);
    const odds = TOKEN_ODDS[category] ?? 0.7;
    const sizeBase = p.tvl_usd <= 3e8 ? p.tvl_usd
      : 3e8 * Math.pow(p.tvl_usd / 3e8, 0.75);
    const implied = Math.max(1, Math.round(
      sizeBase * multiple * momentum * seasoning * reach * odds,
    ));
    return { p, category, multiple, momentum, seasoning, reach, odds, implied, years };
  });

  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd);
  // The watchlist is the floor: every watchlist protocol is on the board,
  // then the strongest early finds below the floor fill it out.
  const picked = scored.filter((s) => watch.has(s.p.slug));
  for (const s of scored) {
    if (picked.length >= BOARD_SIZE) break;
    if (!watch.has(s.p.slug)) picked.push(s);
  }
  picked.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd);

  const rows: Row[] = picked.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: s.implied,
    farm_steps: farmSteps(s.p, s.odds),
    category: s.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    watchlist: watch.has(s.p.slug),
    multiple: Number(s.multiple.toFixed(3)),
    momentum: Number(s.momentum.toFixed(3)),
    seasoning: Number(s.seasoning.toFixed(3)),
    reach: Number(s.reach.toFixed(3)),
    odds: s.odds,
    signal: signalScore(s.p, s.years),
    tier: tierOf(i + 1, watch.has(s.p.slug)),
  }));

  const benchmarks = [...byCategory.entries()]
    .map(([category, v]) => ({ category, multiple: Number(v.multiple.toFixed(3)), peers: v.peers }))
    .sort((a, b) => b.multiple - a.multiple)
    .slice(0, 14);
  const launched = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 8)
    .map((p) => ({
      name: p.name, category: p.category ?? "Uncategorised",
      mcap_usd: p.mcap_usd!, tvl_usd: p.tvl_usd,
    }));

  const radar: Radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    universe: snapshot.protocols.length,
    pre_token: candidates.length,
    traded: snapshot.protocols.length - snapshot.protocols.filter(
      (p) => p.gecko_id === null && p.symbol === null).length,
    watchlist_size: snapshot.watchlist.length,
    global_multiple: Number(global.toFixed(3)),
    rows,
    benchmarks,
    launched,
  };
  return { board: rows, radar };
}

/** The gate's board rules, checked locally so a bad board never ships. */
export function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `rows=${rows.length}`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Infinity;
  for (const [i, row] of rows.entries()) {
    if (!slugs.has(row.slug)) return `unknown slug ${row.slug}`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `rank gap at ${row.slug}`;
    if (row.implied_value_usd > previous) return `value rises at rank ${row.rank}`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `farm_steps count at ${row.slug}`;
    }
    for (const step of row.farm_steps) {
      const length = step.trim().length;
      if (length < 20 || length > 600) return `farm step length at ${row.slug}`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
