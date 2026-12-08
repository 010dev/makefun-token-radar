/* Token Radar's one pure model. Classic script in the page; CommonJS in Node. */
(function (root, factory) {
  const engine = factory();
  if (typeof module === 'object' && module.exports) module.exports = engine;
  else root.RadarEngine = engine;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const MODEL_VERSION = 'signal-ledger-1';
  const CONSTANTS = Object.freeze({ reference: 50000000, multiple: 0.25, exponent: 0.75,
    growthMissing: 0.90, ageMissing: 0.65, ageCap: 730, valueCap: 100000000000000,
    peerPrior: 10, pageSize: 40 });
  const CAPTURE_TABLE = [
    { factor: 0.05, categories: ['CEX'], reason: 'Custodied reserves are a weak proxy for protocol token rights.' },
    { factor: 0.20, categories: ['Bridge', 'Canonical Bridge', 'Cross Chain Bridge'], reason: 'Underlying or bridged assets are mostly pass-through capital.' },
    { factor: 0.30, categories: ['Liquid Staking', 'Staking Pool', 'Liquid Restaking', 'Restaking', 'Restaked BTC', 'Anchor BTC', 'Decentralized BTC', 'Stablecoin Wrapper'], reason: 'Underlying capital is not incremental token capture.' },
    { factor: 0.55, categories: ['RWA', 'CeDeFi', 'Crypto Card Issuer'], reason: 'Value may reside in offchain or restricted claims; access is unverified.' },
    { factor: 0.65, categories: ['Risk Curators'], reason: 'Managed assets may overlap underlying platforms; attribution is discounted.' },
    { factor: 0.75, categories: ['Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Leveraged Farming', 'Farm', 'Liquidity Manager', 'CDP Manager'], reason: 'Layered capital management can overlap underlying activity.' },
    { factor: 0.85, categories: ['CDP', 'Dual-Token Stablecoin', 'Algo-Stables', 'Stablecoin Issuer'], reason: 'Collateral backing is not equivalent to token-holder value.' },
    { factor: 1.00, categories: ['Dexs', 'Lending', 'Derivatives', 'Options', 'Payments', 'Prediction Market'], reason: 'Market activity reference; fee capture and safety remain unverified.' }
  ];
  const FALLBACK = { factor: 0.70, reason: 'Fallback assumption: this category needs individual interpretation.' };
  const LOW_FEE_CHAINS = ['Arbitrum', 'Base', 'Optimism', 'Polygon', 'Solana'];
  const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const clip = (x, low, high) => Math.min(high, Math.max(low, x));
  const known = value => typeof value === 'number' && Number.isFinite(value);
  const uniqueChains = protocol => [...new Set(protocol.chains || [])].sort(compareText);
  const money = value => '$' + value.toLocaleString('en-US', { maximumFractionDigits: 2 });

  // Strict calendar dates; reject rollover dates such as February 30. Always UTC.
  function utcDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const time = Date.parse(value + 'T00:00:00.000Z');
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
    return time / 86400000;
  }

  function tokenStatus(protocol) {
    return protocol.gecko_id === null && protocol.symbol === null ? 'no-token-recorded' : 'token-recorded';
  }

  function listingAge(asOf, listedAt) {
    const end = utcDay(asOf);
    if (end === null) throw new Error('Invalid snapshot.as_of: expected a real YYYY-MM-DD UTC date');
    const start = utcDay(listedAt);
    return start === null ? null : Math.max(0, Math.floor(end - start));
  }

  function median(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function categoryBenchmarks(protocols) {
    const samples = new Map();
    const all = [];
    for (const p of protocols) {
      if (!samples.has(p.category)) samples.set(p.category, []);
      if (known(p.change_7d)) {
        const g = clip(p.change_7d, -50, 50);
        samples.get(p.category).push(g);
        all.push(g);
      }
    }
    const globalMedian = median(all);
    const categories = Object.create(null);
    for (const [category, values] of samples) {
      const n = values.length;
      const m = n ? median(values) : globalMedian;
      categories[category] = { n, median: m,
        peer: (n * m + CONSTANTS.peerPrior * globalMedian) / (n + CONSTANTS.peerPrior) };
    }
    return { globalMedian, knownCount: all.length, categories };
  }

  function valueBreakdown(protocol, asOf, benchmarks) {
    const T = protocol.tvl_usd;
    if (!known(T) || T <= 0) throw new Error('Invalid positive TVL for ' + protocol.slug);
    const age = listingAge(asOf, protocol.listed_at);
    const peer = benchmarks.categories[protocol.category] || { n: 0, median: benchmarks.globalMedian, peer: benchmarks.globalMedian };
    const growth = known(protocol.change_7d) ? clip(protocol.change_7d, -50, 50) : null;
    const absolute = growth === null ? null : clip(growth, -25, 25) / 25;
    const relative = growth === null ? null : clip(growth - peer.peer, -25, 25) / 25;
    const capture = CAPTURE_TABLE.find(row => row.categories.includes(protocol.category));
    const C = (capture || FALLBACK).factor;
    const B = CONSTANTS.multiple * CONSTANTS.reference * Math.pow(T / CONSTANTS.reference, CONSTANTS.exponent);
    const G = growth === null ? CONSTANTS.growthMissing : Math.exp(0.35 * absolute + 0.25 * relative);
    const A = age === null ? CONSTANTS.ageMissing : 0.65 + 0.35 * Math.sqrt(clip(age, 0, 730) / 730);
    const k = uniqueChains(protocol).length;
    const H = 1 + 0.04 * Math.min(Math.log2(Math.max(1, k)), 3);
    const uncapped = B * G * A * C * H;
    const flags = [];
    if (growth === null) flags.push('Weekly growth unknown: G = 0.90');
    if (growth !== null && growth !== protocol.change_7d) flags.push('Raw growth clipped to ±50 percentage points');
    if (absolute !== null && (Math.abs(growth) > 25 || Math.abs(growth - peer.peer) > 25)) flags.push('Momentum contribution bounded at ±25 percentage points');
    if (age === null) flags.push('Listing age unknown: A = 0.65');
    const listedDay = utcDay(protocol.listed_at);
    if (listedDay !== null && listedDay > utcDay(asOf)) flags.push('Future listing date: arithmetic age is zero');
    if (!k) flags.push('Chain unknown: execution disabled');
    if (!capture) flags.push('Fallback category assumption');
    if (tokenStatus(protocol) === 'no-token-recorded' && protocol.mcap_usd !== null) flags.push('Market cap conflicts with absent token identifiers');
    if (uncapped > CONSTANTS.valueCap) flags.push('Final scenario value capped');
    return { model_version: MODEL_VERSION, age_days: age, chain_count: k, growth_used: growth,
      peer_growth: peer.peer, peer_count: peer.n, peer_median: peer.median,
      universe_median: benchmarks.globalMedian, absolute, relative, B, G, A, C, H,
      capture_reason: (capture || FALLBACK).reason, flags,
      input_completeness: [growth !== null, age !== null, k > 0, protocol.category !== null].filter(Boolean).length,
      without_category: Math.round(clip(B * G * A * H, 1, CONSTANTS.valueCap)),
      neutral_missing_growth: Math.round(clip(B * (growth === null ? 1 : G) * A * C * H, 1, CONSTANTS.valueCap)),
      implied_value_usd: Math.round(clip(uncapped, 1, CONSTANTS.valueCap)) };
  }

  // Counts include approval, entry and an exit. Research branches spend nothing by default.
  function actionFamily(category) {
    if (['Lending', 'Collateral Markets', 'Collateral Management'].includes(category)) return {
      label: 'Supply / withdraw', tx: [3, 4], setup: [20, 30], research: false,
      verify: 'Inspect supported supply assets, utilization and withdrawal liquidity.',
      action: 'If verified, approve only the trial amount if needed; supply without borrowing.',
      exit: 'Test a small withdrawal, then remove the rest; stop deposits if liquidity is constrained.',
      counts: '0–1 approval, 1 supply, 1 test withdrawal, 1 final withdrawal' };
    if (['Dexs', 'Liquidity Manager'].includes(category)) return {
      label: 'Inspect / provide liquidity', tx: [4, 6], setup: [25, 40], research: false,
      verify: 'Identify an understandable supported pair, fee tier, price risk and withdrawal route; otherwise stop.',
      action: 'If suitable, split the trial budget across the actual pair and add a small LP position. Quote any necessary swap and slippage first.',
      exit: 'Remove a test portion and then the remainder; record slippage and asset balances. Do not repeat swaps for activity.',
      counts: '1–2 approvals, 0–1 necessary swap, 1 add, 1 test removal, 1 final removal' };
    if (['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Leveraged Farming', 'Farm', 'CDP Manager'].includes(category)) return {
      label: 'Verify vault / redeem', tx: [3, 4], setup: [20, 30], research: false,
      verify: 'Verify the manager’s vault, asset, exposure and exit queue. A curator may not be the custody app.',
      action: 'If a supported vault is verified, approve only the trial amount, deposit without leverage and record shares.',
      exit: 'Test partial redemption, then redeem the rest under the actual queue. Unsupported vaults stay research-only.',
      counts: '0–1 approval, 1 deposit, 1 test redemption, 1 final redemption' };
    if (CAPTURE_TABLE[2].categories.includes(category)) return {
      label: 'Inspect receipt / redeem', tx: [2, 4], setup: [20, 30], research: false,
      verify: 'Confirm supported assets, receipt conversion, unbonding and redemption. Native asset support is unverified.',
      action: 'If eligible within budget, open a small supported position; retain receipt and conversion details.',
      exit: 'Complete redemption under the verified queue. Unbonding duration and liquidity remain unknown until checked.',
      counts: '0–2 approvals, 1 entry, 1 redemption; extra queue transactions require a new quote' };
    if (CAPTURE_TABLE[1].categories.includes(category)) return {
      label: 'Genuine transfer only', tx: [2, 4], setup: [15, 30], research: true,
      verify: 'Verify a genuine transfer need, supported asset and both endpoints; otherwise observe only.',
      action: 'For a real need, quote both directions and send a small supported test. Verify receipt before further use.',
      exit: 'Verify and complete the needed return. Account for settlement and bridge fees separately.',
      counts: '0–2 approvals, 1 outbound transfer, 1 return; bridge/service fees unpriced' };
    if (['Derivatives', 'Options', 'Prediction Market', 'Interest Rate Derivatives', 'Options Vault'].includes(category)) return {
      label: 'Research market rules', tx: [2, 4], setup: [20, 40], research: true,
      verify: 'Read liquidation and settlement rules; use a public practice workflow if available.',
      action: 'Research first. Consider only a permitted fully funded bounded-loss action. No borrowing or leverage; budget full loss.',
      exit: 'Verify closing/settlement before entry, then exit by those rules. Quote spreads and market fees separately.',
      counts: '0–2 approvals, 1 entry, 1 close/settlement; spread and market fees unpriced' };
    if (['RWA', 'CeDeFi', 'Crypto Card Issuer', 'OTC Marketplace', 'Uncollateralized Lending'].includes(category)) return {
      label: 'Verify restricted access', tx: [3, 4], setup: [20, 30], research: true,
      verify: 'Check jurisdiction, permissions, minimum size, counterparty and redemption. Retail access is unverified.',
      action: 'Spend $0 by default. If access and minimum size fit the budget, test a supported deposit; otherwise record the blocker.',
      exit: 'Test and complete redemption if a position exists. Verify issuer fees and delays; token liquidity is unverified.',
      counts: '0–1 approval, 1 deposit, 1 test redemption, 1 final redemption; issuer fees unpriced' };
    if (CAPTURE_TABLE[6].categories.includes(category)) return {
      label: 'Inspect collateral / redeem', tx: [3, 4], setup: [20, 30], research: false,
      verify: 'Verify collateral, mint/redeem mechanics and a supported non-leveraged deposit route.',
      action: 'Use only that bounded route. Do not create debt or assume asset support; stop if it exceeds budget.',
      exit: 'Test partial redemption then fully unwind. Verify collateral and redemption limits before entry.',
      counts: '0–1 approval, 1 deposit, 1 test redemption, 1 final redemption' };
    if (category === 'CEX') return {
      label: 'Custody research only', tx: [0, 0], setup: [15, 20], research: true,
      verify: 'Verify eligibility and any published incentive. Custodied reserves do not establish a launch opportunity.',
      action: 'Deposit $0. Inspect funding, custody and withdrawal terms; record any legitimate use.',
      exit: 'No position is opened. Before any separate use, verify withdrawal limits and service charges.',
      counts: '0 transactions; any later execution needs a separate plan and quotes' };
    return { label: 'Service checklist first', tx: [0, 0], setup: [15, 30], research: true,
      verify: 'Identify prerequisites: quoted cover, genuine payment, voting eligibility or supported chain activity.',
      action: 'Spend $0 until a supported action is established. Record assets, permissions and fees; no assumed deposit route.',
      exit: 'Keep execution off without a bounded unwind. Verify cancellation, settlement or exit terms before use.',
      counts: '0 default transactions; premiums and service fees require a separate quote' };
  }

  function makeFarmPlan(protocol, selectedChain, allowance) {
    const chains = uniqueChains(protocol);
    const chain = chains.includes(selectedChain) ? selectedChain : chains.find(c => LOW_FEE_CHAINS.includes(c)) || chains[0] || null;
    const baseRange = chain === null ? [0, 0] : LOW_FEE_CHAINS.includes(chain) ? [0.10, 1] : chain === 'Ethereum' ? [3, 15] : [1, 10];
    const feeRange = allowance && allowance.length === 2 && allowance.every(n => known(n) && n >= 0) && allowance[1] >= allowance[0] ? allowance : baseRange;
    const principal = protocol.tvl_usd < 50000000 ? 25 : protocol.tvl_usd < 500000000 ? 50 : 100;
    const reviewDays = principal === 25 ? 7 : principal === 50 ? 14 : 30;
    const family = actionFamily(protocol.category);
    const feeStop = Math.min(10, principal * 0.10);
    const feeMin = Math.round(feeRange[0] * family.tx[0] * 100) / 100;
    const feeMax = Math.round(feeRange[1] * family.tx[1] * 100) / 100;
    const mode = !chain ? 'Resolve chain first' : family.research ? 'Research first' : feeMin > feeStop ? 'Observe until within budget' : 'Quote before action';
    const feeText = money(feeMin) + '–' + money(feeMax);
    const step = (title, action, cost, time) => ({ title, action, cost, time, text: `${title}. ${action} Cost: ${cost}. Time: ${time}.` });
    const steps = [
      step('Verify the route', `Verify ${protocol.name} on ${chain || 'an unknown chain'} in official documentation. ${family.verify}`, '$0 research', '10–15 min within setup'),
      step('Set limits', `Trial ceiling ${money(principal)} principal at risk. Quote ${family.tx[0]}–${family.tx[1]} lifecycle transactions at ${money(feeRange[0])}–${money(feeRange[1])} each. Stop if all quoted fees exceed ${money(feeStop)} or the minimum deposit exceeds the ceiling. Fund only ${chain || 'a verified chain'}; required bridging is separate and unpriced.`, `${feeText} modeled network fees; principal is separate`, '5 min within setup'),
      step('Small supported action', family.action + ' No action until verification and the fee stop pass.', family.research ? '$0 default execution; conditional fees within lifecycle allowance' : 'entry and optional approval within lifecycle allowance', `${family.setup[0]}–${family.setup[1]} min total setup including steps 1–3`),
      step('Observe, do not manufacture activity', `Review health weekly; decide again on day ${reviewDays}. This is a review schedule, never a qualifying period. Record exposure and actual lockups; no repeated self-swaps.`, '$0; no scheduled transactions', '5 min per weekly review'),
      step('Test and complete exit', family.exit + ' Requote remaining lifecycle costs against the fee stop before proceeding.', 'exit included in lifecycle allowance; extra service fees unpriced', '5–10 min plus verified queue/settlement'),
      step('Record and verify', 'Log returned principal, shares, fees and outcomes. Verify official eligibility before any claim. This snapshot establishes no reward program, launch or allocation.', '$0 logging; a future claim needs its own fee quote', '5 min at review close')
    ];
    return { chain, alternatives: chains.filter(c => c !== chain), family: family.label, mode,
      trial_principal: principal, default_principal: family.research || !chain || feeMin > feeStop ? 0 : principal,
      fee_per_tx: feeRange, tx_min: family.tx[0], tx_max: family.tx[1], transaction_budget: family.counts,
      fee_min: feeMin, fee_max: feeMax, fee_stop: feeStop, review_days: reviewDays,
      setup_minutes: family.setup, review_minutes: 5, exit_minutes: [5, 10], log_minutes: 5,
      total_minutes: [family.setup[0] + Math.ceil(reviewDays / 7) * 5 + 10, family.setup[1] + Math.ceil(reviewDays / 7) * 5 + 15],
      steps };
  }

  function rankProtocols(snapshot) {
    const benchmarks = categoryBenchmarks(snapshot.protocols);
    const watched = new Set(snapshot.watchlist);
    const rows = snapshot.protocols.map(p => {
      const model = valueBreakdown(p, snapshot.as_of, benchmarks);
      const plan = makeFarmPlan(p);
      const growthReason = model.growth_used === null ? 'growth unknown' : model.growth_used >= model.peer_growth ? 'above peer growth' : 'below peer growth';
      const reason = `${growthReason}; capture ×${model.C.toFixed(2)}; ${model.age_days === null ? 'age unknown' : 'age ×' + model.A.toFixed(3)}`;
      return { ...p, token_status: tokenStatus(p), watchlist: watched.has(p.slug),
        implied_value_usd: model.implied_value_usd, model, plan, rationale: reason,
        farm_steps: plan.steps.map(s => s.text) };
    }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || compareText(a.slug, b.slug));
    const tvlSorted = [...rows].sort((a, b) => b.tvl_usd - a.tvl_usd || compareText(a.slug, b.slug));
    const tvlRanks = new Map(tvlSorted.map((r, i) => [r.slug, i + 1]));
    const cohortTVL = new Map();
    for (const status of ['no-token-recorded', 'token-recorded']) {
      tvlSorted.filter(r => r.token_status === status).forEach((r, i) => cohortTVL.set(r.slug, i + 1));
    }
    const positions = { 'no-token-recorded': 0, 'token-recorded': 0 };
    rows.forEach((row, i) => {
      row.rank = i + 1;
      row.tvl_rank = tvlRanks.get(row.slug);
      row.cohort_rank = ++positions[row.token_status];
      row.cohort_tvl_rank = cohortTVL.get(row.slug);
    });
    return rows;
  }

  function validateBoard(rows, snapshot) {
    if (!Array.isArray(rows) || rows.length !== snapshot.protocols.length) throw new Error('Board must contain every snapshot protocol exactly once');
    const expected = new Set(snapshot.protocols.map(p => p.slug));
    const seen = new Set();
    let previous = Infinity;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!expected.has(r.slug) || seen.has(r.slug)) throw new Error('Unknown or repeated board slug: ' + r.slug);
      seen.add(r.slug);
      if (r.rank !== i + 1) throw new Error('Non-contiguous rank at ' + r.slug);
      const v = r.implied_value_usd;
      if (!Number.isSafeInteger(v) || v < 1 || v > CONSTANTS.valueCap || v > previous) throw new Error('Invalid or unsorted value at ' + r.slug);
      if (i && v === previous && compareText(rows[i - 1].slug, r.slug) >= 0) throw new Error('Invalid slug tie-break');
      previous = v;
      if (!Array.isArray(r.farm_steps) || r.farm_steps.length !== 6 || r.farm_steps.some(s => typeof s !== 'string' || s.trim().length < 20 || s.trim().length > 600)) throw new Error('Invalid six-step farm plan: ' + r.slug);
      if (r.farm_steps.some((s, j) => s !== r.plan.steps[j].text)) throw new Error('Plan serialization mismatch: ' + r.slug);
    }
    if (rows.length > 1 && new Set(rows.map(r => r.implied_value_usd)).size === 1) throw new Error('All board values are equal');
    if (snapshot.watchlist.some(slug => !seen.has(slug))) throw new Error('Watchlist coverage incomplete');
    return true;
  }

  return { MODEL_VERSION, CONSTANTS, CAPTURE_TABLE, FALLBACK, LOW_FEE_CHAINS, utcDay,
    tokenStatus, listingAge, categoryBenchmarks, valueBreakdown, rankProtocols, makeFarmPlan, validateBoard };
});
