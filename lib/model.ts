import { createRequire } from 'node:module';

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  listed_at_raw: string | null;
  gecko_id: string | null;
  symbol: string | null;
}
export interface Snapshot { as_of: string; protocols: Protocol[]; watchlist: string[] }
export interface ModelBreakdown {
  model_version: string; age_days: number | null; chain_count: number; growth_used: number | null;
  peer_growth: number; peer_count: number; peer_median: number; universe_median: number;
  absolute: number | null; relative: number | null; B: number; G: number; A: number; C: number; H: number;
  capture_reason: string; flags: string[]; input_completeness: number;
  without_category: number; neutral_missing_growth: number; implied_value_usd: number;
}
export interface FarmStep { title: string; action: string; cost: string; time: string; text: string }
export interface FarmPlan {
  chain: string | null; alternatives: string[]; family: string; mode: string;
  trial_principal: number; default_principal: number; fee_per_tx: number[];
  tx_min: number; tx_max: number; transaction_budget: string; fee_min: number; fee_max: number;
  fee_stop: number; review_days: number; setup_minutes: number[]; review_minutes: number;
  exit_minutes: number[]; log_minutes: number; total_minutes: number[]; steps: FarmStep[];
}
export interface BoardRow extends Protocol {
  farm_economics: { hours: number; principal: number; fees: number; upside: number; net: number; net_per_hour: number; verdict: string };
  launch_odds: { probability: number; n: number; tokens: number; prior: number; base: number;
    momentum_n: number; momentum_tokens: number; momentum_rate: number };
  rank: number; tvl_rank: number; cohort_rank: number; cohort_tvl_rank: number;
  token_status: 'no-token-recorded' | 'token-recorded'; watchlist: boolean;
  implied_value_usd: number; model: ModelBreakdown; plan: FarmPlan; rationale: string; farm_steps: string[];
}
interface Benchmarks { globalMedian: number; knownCount: number; categories: Record<string, {n: number; median: number; peer: number}> }
interface Engine {
  modelEvidence(protocols: Protocol[], asOf: string): object;
  MODEL_VERSION: string;
  utcDay(value: unknown): number | null;
  tokenStatus(protocol: Protocol): BoardRow['token_status'];
  listingAge(asOf: string, listedAt: string | null): number | null;
  categoryBenchmarks(protocols: Protocol[]): Benchmarks;
  valueBreakdown(protocol: Protocol, asOf: string, benchmarks: Benchmarks): ModelBreakdown;
  rankProtocols(snapshot: Snapshot): BoardRow[];
  makeFarmPlan(protocol: Protocol, selectedChain?: string, allowance?: number[]): FarmPlan;
  validateBoard(rows: BoardRow[], snapshot: Snapshot): boolean;
}
export const engine = createRequire(import.meta.url)('../dashboard/engine.js') as Engine;
export const utcDay = engine.utcDay;
export const listingAge = engine.listingAge;

function object(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(where + ' must be an object');
  return value as Record<string, unknown>;
}
function nullableString(value: unknown, where: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new Error(where + ' must be a string or null');
  return value;
}
function requiredString(value: unknown, where: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(where + ' must be a nonempty string');
  return value;
}
function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function parseSnapshot(text: string): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error('Invalid snapshot JSON: ' + (error instanceof Error ? error.message : String(error)));
  }
  const raw = object(parsed, 'snapshot');
  const as_of = requiredString(raw.as_of, 'snapshot.as_of');
  if (utcDay(as_of) === null) throw new Error('snapshot.as_of must be a real YYYY-MM-DD UTC date');
  if (!Array.isArray(raw.protocols) || !raw.protocols.length) throw new Error('snapshot.protocols must be a nonempty array');
  const seen = new Set<string>();
  const protocols = raw.protocols.map((value, i): Protocol => {
    const p = object(value, `protocols[${i}]`);
    const slug = requiredString(p.slug, `protocols[${i}].slug`);
    if (seen.has(slug)) throw new Error('Duplicate snapshot slug: ' + slug);
    seen.add(slug);
    const tvl = finiteOrNull(p.tvl_usd);
    if (tvl === null || tvl <= 0) throw new Error(slug + '.tvl_usd must be finite and positive');
    if (!Array.isArray(p.chains) || p.chains.some(c => typeof c !== 'string' || !c.trim())) throw new Error(slug + '.chains must be an array of nonempty labels');
    const listed_at_raw = nullableString(p.listed_at, slug + '.listed_at');
    return { slug, name: requiredString(p.name, slug + '.name'), category: nullableString(p.category, slug + '.category'),
      chains: p.chains as string[], tvl_usd: tvl, change_7d: finiteOrNull(p.change_7d), mcap_usd: finiteOrNull(p.mcap_usd),
      listed_at: utcDay(listed_at_raw) === null ? null : listed_at_raw, listed_at_raw,
      gecko_id: nullableString(p.gecko_id, slug + '.gecko_id'), symbol: nullableString(p.symbol, slug + '.symbol') };
  });
  if (!Array.isArray(raw.watchlist) || raw.watchlist.some(s => typeof s !== 'string' || !seen.has(s))) throw new Error('watchlist must contain only snapshot slugs');
  const watchlist = raw.watchlist as string[];
  if (new Set(watchlist).size !== watchlist.length) throw new Error('watchlist contains duplicate slugs');
  return { as_of, protocols, watchlist };
}

export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const rows = engine.rankProtocols(snapshot);
  engine.validateBoard(rows, snapshot);
  return rows;
}
