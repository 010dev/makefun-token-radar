/* Token Radar's one pure model. Classic script in the page; CommonJS in Node. */
(function (root, factory) {
  const engine = factory();
  if (typeof module === 'object' && module.exports) module.exports = engine;
  else root.RadarEngine = engine;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const MODEL_VERSION = 'signal-ledger-3';
  const CONSTANTS = Object.freeze({ reference: 50000000, multiple: 0.25, exponent: 0.75,
    growthMissing: 0.90, ageMissing: 0.65, ageCap: 730, valueCap: 100000000000000,
    peerPrior: 10, pageSize: 40 });
  const CAPTURE_TABLE = [
    { factor: 0.05, categories: ['CEX'], reason: 'Reserves weakly proxy token rights.' },
    { factor: 0.20, categories: ['Bridge', 'Canonical Bridge', 'Cross Chain Bridge'], reason: 'Mostly pass-through capital.' },
    { factor: 0.30, categories: ['Liquid Staking', 'Staking Pool', 'Liquid Restaking', 'Restaking', 'Restaked BTC', 'Anchor BTC', 'Decentralized BTC', 'Stablecoin Wrapper'], reason: 'Underlying assets are not token capture.' },
    { factor: 0.55, categories: ['RWA', 'CeDeFi', 'Crypto Card Issuer'], reason: 'Offchain/restricted claims; access unknown.' },
    { factor: 0.65, categories: ['Risk Curators'], reason: 'Managed assets can overlap platforms.' },
    { factor: 0.75, categories: ['Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Leveraged Farming', 'Farm', 'Liquidity Manager', 'CDP Manager'], reason: 'Layered TVL can overlap.' },
    { factor: 0.85, categories: ['CDP', 'Dual-Token Stablecoin', 'Algo-Stables', 'Stablecoin Issuer'], reason: 'Collateral is not token-holder value.' },
    { factor: 1.00, categories: ['Dexs', 'Lending', 'Derivatives', 'Options', 'Payments', 'Prediction Market'], reason: 'Activity reference; capture unverified.' }
  ];
  const FALLBACK = { factor: 0.70, reason: 'Fallback; review this category.' };
  const LOW_FEE_CHAINS = ['Arbitrum', 'Base', 'Optimism', 'Polygon', 'Solana'];
  const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const clip = (x, low, high) => Math.min(high, Math.max(low, x));
  const known = value => typeof value === 'number' && Number.isFinite(value);
  const uniqueChains = protocol => [...new Set(protocol.chains || [])].sort(compareText);
  const money = value => '$' + value.toLocaleString('en-US', { maximumFractionDigits: 2 });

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

  function tokenGroups(protocols) {
    const parent = new Map(protocols.map(p => [p.slug, p.slug]));
    const owners = new Map();
    const root = key => parent.get(key) === key ? key : root(parent.get(key));
    for (const p of [...protocols].sort((a, b) => compareText(a.slug, b.slug))) {
      for (const field of ['gecko_id', 'symbol']) {
        if (!p[field]) continue;
        const key = field + ':' + p[field].toLowerCase();
        if (owners.has(key)) {
          const a = root(p.slug), b = root(owners.get(key));
          parent.set(compareText(a, b) < 0 ? b : a, compareText(a, b) < 0 ? a : b);
        } else owners.set(key, p.slug);
      }
    }
    return new Map(protocols.map(p => [p.slug, root(p.slug)]));
  }

  function hashGroup(key) {
    let hash = 2166136261;
    for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
    return hash >>> 0;
  }
  const recorded = p => Number(tokenStatus(p) === 'token-recorded');
  const sizeBand = p => p.tvl_usd < 50000000 ? 0 : p.tvl_usd < 500000000 ? 1 : 2;
  const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const hasCap = p => recorded(p) && known(p.mcap_usd) && p.mcap_usd > 0;

  const momentumBand = p => !known(p.change_7d) ? -1 : p.change_7d < -5 ? 0 : p.change_7d > 5 ? 2 : 1;
  function peerOdds(protocol, reference, groups = tokenGroups([...reference, protocol]), momentum = true) {
    reference = reference.filter(p => groups.get(p.slug) !== groups.get(protocol.slug));
    const peers = reference.filter(p => p.category === protocol.category && sizeBand(p) === sizeBand(protocol));
    const prior = mean(reference.map(recorded)) ?? 0.5;
    const tokens = peers.reduce((sum, p) => sum + recorded(p), 0);
    const base = (tokens + 10 * prior) / (peers.length + 10);
    const growth = reference.filter(p => momentumBand(p) === momentumBand(protocol));
    const growthTokens = growth.reduce((sum, p) => sum + recorded(p), 0);
    const rate = (growthTokens + 10 * prior) / (growth.length + 10);
    const yes = base * rate * (1 - prior), no = (1 - base) * (1 - rate) * prior;
    const probability = momentum && yes + no ? yes / (yes + no) : base;
    return { probability, n: peers.length, tokens, prior, base, momentum_n: growth.length, momentum_tokens: growthTokens, momentum_rate: rate };
  }

  function validationSplit(protocols, temporal = false) {
    const rows = [...protocols].sort((a, b) => compareText(a.slug, b.slug));
    const groups = tokenGroups(rows);
    let cutoff = null;
    const dates = new Map();
    if (temporal) {
      for (const p of rows) {
        const key = groups.get(p.slug), day = utcDay(p.listed_at);
        dates.set(key, day === null || dates.get(key) === null ? null : Math.max(day, dates.get(key) ?? day));
      }
      const ordered = [...dates.values()].filter(known).sort((a, b) => a - b);
      cutoff = ordered[Math.floor(ordered.length * 0.75)] ?? null;
    }
    const fit = [], test = [], excluded = [];
    for (const p of rows) {
      const key = groups.get(p.slug), day = dates.get(key);
      if (temporal && (day === null || cutoff === null)) excluded.push(p);
      else (temporal ? day >= cutoff : hashGroup(key) % 4 === 0) ? test.push(p) : fit.push(p);
    }
    return { fit, test, excluded, cutoff };
  }

  function fitCurve(rows) {
    const sample = rows.filter(hasCap);
    if (sample.length < 2) return null;
    const x = sample.map(p => Math.log(p.tvl_usd / CONSTANTS.reference));
    const y = sample.map(p => Math.log(p.mcap_usd));
    const mx = mean(x), my = mean(y);
    const variance = x.reduce((sum, v) => sum + (v - mx) ** 2, 0);
    const slope = variance ? x.reduce((sum, v, i) => sum + (v - mx) * (y[i] - my), 0) / variance : 0;
    return { intercept: my - slope * mx, slope };
  }

  function ranks(values) {
    const order = values.map((value, i) => ({ value, i })).sort((a, b) => a.value - b.value);
    const result = [];
    for (let i = 0; i < order.length;) {
      let end = i + 1;
      while (end < order.length && order[end].value === order[i].value) end++;
      for (let j = i; j < end; j++) result[order[j].i] = (i + end - 1) / 2;
      i = end;
    }
    return result;
  }
  function valueMetrics(predicted, actual) {
    if (!actual.length) return { rho: null, log_error: null };
    const x = ranks(predicted), y = ranks(actual), mx = mean(x), my = mean(y);
    const covariance = x.reduce((sum, v, i) => sum + (v - mx) * (y[i] - my), 0);
    const scale = Math.sqrt(x.reduce((s, v) => s + (v - mx) ** 2, 0) * y.reduce((s, v) => s + (v - my) ** 2, 0));
    return { rho: scale ? covariance / scale : null,
      log_error: median(actual.map((v, i) => Math.abs(v - predicted[i]))) };
  }
  function oddsMetrics(predicted, labels, prior) {
    let wins = 0, pairs = 0;
    for (let i = 0; i < labels.length; i++) if (labels[i]) {
      for (let j = 0; j < labels.length; j++) if (!labels[j]) {
        pairs++;
        wins += predicted[i] > predicted[j] ? 1 : predicted[i] === predicted[j] ? 0.5 : 0;
      }
    }
    return { auc: pairs ? wins / pairs : null,
      brier: mean(labels.map((y, i) => (y - predicted[i]) ** 2)),
      baseline_brier: mean(labels.map(y => (y - prior) ** 2)) };
  }
  function evaluateSplit(split, asOf) {
    const { fit, test } = split;
    const curve = fitCurve(fit), caps = test.filter(hasCap);
    const peers = categoryBenchmarks(fit);
    const actual = caps.map(p => Math.log(p.mcap_usd));
    const fixed = caps.map(p => Math.log(valueBreakdown(p, asOf, peers).implied_value_usd));
    const predicted = caps.map(p => curve ? curve.intercept + curve.slope * Math.log(p.tvl_usd / CONSTANTS.reference) : null);
    return { fit: fit.length, test: test.length, excluded: split.excluded.length,
      cutoff: split.cutoff === null ? null : new Date(split.cutoff * 86400000).toISOString().slice(0, 10),
      cap_fit: fit.filter(hasCap).length, cap_test: caps.length, curve,
      fitted: curve ? valueMetrics(predicted, actual) : { rho: null, log_error: null },
      scenario: valueMetrics(fixed, actual),
      odds: oddsMetrics(test.map(p => peerOdds(p, fit).probability), test.map(recorded), mean(fit.map(recorded)) ?? 0.5) };
  }
  function modelEvidence(protocols, asOf) {
    return { hash: evaluateSplit(validationSplit(protocols), asOf),
      listing: evaluateSplit(validationSplit(protocols, true), asOf),
      positive_caps: protocols.filter(hasCap).length,
      tokens: protocols.filter(recorded).length,
      stability: rankStability(protocols, asOf) };
  }

  function rankStability(protocols, asOf) {
    const ordered = [...protocols].sort((a, b) => compareText(a.slug, b.slug));
    const ids = tokenGroups(ordered), groups = new Map();
    for (const p of ordered) {
      const key = ids.get(p.slug);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    const clusters = [...groups.values()];
    const candidates = ordered.filter(p => !recorded(p));
    const rank = sample => {
      const peers = categoryBenchmarks(sample);
      return candidates.map(p => ({ slug: p.slug, value: valueBreakdown(p, asOf, peers).implied_value_usd }))
        .sort((a, b) => b.value - a.value || compareText(a.slug, b.slug));
    };
    const top = rank(ordered).slice(0, 10).map((p, i) => ({ slug: p.slug, rank: i + 1, low: candidates.length, high: 1 }));
    let seed = 4;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let draw = 0; draw < 200; draw++) {
      const sample = [];
      for (let i = 0; i < clusters.length; i++) sample.push(...clusters[Math.floor(random() * clusters.length)]);
      const positions = new Map(rank(sample).map((p, i) => [p.slug, i + 1]));
      for (const p of top) {
        p.low = Math.min(p.low, positions.get(p.slug));
        p.high = Math.max(p.high, positions.get(p.slug));
      }
    }
    return { samples: 200, seed: 4, groups: clusters.length, candidates: candidates.length, top };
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
    if (growth === null) flags.push('Growth unknown: G = 0.90');
    if (growth !== null && growth !== protocol.change_7d) flags.push('Growth clipped to ±50pp');
    if (absolute !== null && (Math.abs(growth) > 25 || Math.abs(growth - peer.peer) > 25)) flags.push('Momentum bounded at ±25pp');
    if (age === null) flags.push('Listing age unknown: A = 0.65');
    const listedDay = utcDay(protocol.listed_at);
    if (listedDay !== null && listedDay > utcDay(asOf)) flags.push('Future listing date: arithmetic age is zero');
    if (!k) flags.push('Chain unknown: execution disabled');
    if (!capture) flags.push('Fallback category assumption');
    if (tokenStatus(protocol) === 'no-token-recorded' && protocol.mcap_usd !== null) flags.push('Cap conflicts with absent token IDs');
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

  function actionFamily(category) {
    if (['Lending', 'Collateral Markets', 'Collateral Management'].includes(category)) return {
      label: 'Supply / withdraw', tx: [3, 4], setup: [20, 30], research: false,
      verify: 'Check assets, utilization and exit liquidity.',
      action: 'Approve trial only; supply without borrowing.',
      exit: 'Test withdrawal; exit if liquid.',
      counts: '0–1 approval, supply, test withdrawal, final withdrawal' };
    if (['Dexs', 'Liquidity Manager'].includes(category)) return {
      label: 'Inspect / provide liquidity', tx: [4, 6], setup: [25, 40], research: false,
      verify: 'Check pair, fees, price risk and removal route.',
      action: 'Quote swaps/slippage; add liquidity within budget.',
      exit: 'Test removal; exit. No activity swaps.',
      counts: '1–2 approvals, 0–1 swap, add, test removal, final removal' };
    if (['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Leveraged Farming', 'Farm', 'CDP Manager'].includes(category)) return {
      label: 'Verify vault / redeem', tx: [3, 4], setup: [20, 30], research: false,
      verify: 'Check vault, queue and custody route.',
      action: 'Approve trial, deposit without leverage; log shares.',
      exit: 'Test redemption, then redeem the rest.',
      counts: '0–1 approval, deposit, test redemption, final redemption' };
    if (CAPTURE_TABLE[2].categories.includes(category)) return {
      label: 'Inspect receipt / redeem', tx: [2, 4], setup: [20, 30], research: false,
      verify: 'Check assets, conversion, unbonding and liquidity.',
      action: 'If eligible, trial; log receipt and conversion.',
      exit: 'Verify queue and unbonding before redemption.',
      counts: '0–2 approvals, entry, redemption; requote extras' };
    if (CAPTURE_TABLE[1].categories.includes(category)) return {
      label: 'Genuine transfer only', tx: [2, 4], setup: [15, 30], research: true,
      verify: 'Check transfer need, asset and endpoints.',
      action: 'For real need only, quote both ways and verify receipt.',
      exit: 'Return; quote settlement and bridge fees.',
      counts: '0–2 approvals, outbound, return; service fees unpriced' };
    if (['Derivatives', 'Options', 'Prediction Market', 'Interest Rate Derivatives', 'Options Vault'].includes(category)) return {
      label: 'Research market rules', tx: [2, 4], setup: [20, 40], research: true,
      verify: 'Read liquidation/settlement rules.',
      action: 'Research first. If permitted, budget full loss; no leverage.',
      exit: 'Check closing rules, spreads and fees.',
      counts: '0–2 approvals, entry, close; spread and market fees unpriced' };
    if (['RWA', 'CeDeFi', 'Crypto Card Issuer', 'OTC Marketplace', 'Uncollateralized Lending'].includes(category)) return {
      label: 'Verify restricted access', tx: [3, 4], setup: [20, 30], research: true,
      verify: 'Check jurisdiction, access, minimum and counterparty.',
      action: 'Spend $0 until access/minimum fit; then trial.',
      exit: 'Test redemption; verify issuer fees and delays.',
      counts: '0–1 approval, deposit, test and final redemption; issuer fees unpriced' };
    if (CAPTURE_TABLE[6].categories.includes(category)) return {
      label: 'Inspect collateral / redeem', tx: [3, 4], setup: [20, 30], research: false,
      verify: 'Check collateral and debt-free redemption route.',
      action: 'Use verified route within budget; no debt.',
      exit: 'Check limits; test redemption then exit.',
      counts: '0–1 approval, deposit, test and final redemption' };
    if (category === 'CEX') return {
      label: 'Custody research only', tx: [0, 0], setup: [15, 20], research: true,
      verify: 'Verify eligibility; reserves imply no launch.',
      action: 'Deposit $0; inspect custody terms.',
      exit: 'Verify withdrawal limits before use.',
      counts: '0 transactions; later use needs new quotes' };
    return { label: 'Service checklist first', tx: [0, 0], setup: [15, 30], research: true,
      verify: 'Check cover, payment need, voting rights or chain use.',
      action: 'Spend $0 until permissions and fees verified.',
      exit: 'Verify settlement and exit terms.',
      counts: '0 default transactions; quote service fees separately' };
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
      step('Verify route', `Official docs: ${protocol.name} / ${chain || 'unknown chain'}. ${family.verify}`, '$0', '10–15 min within setup'),
      step('Set limits', `Ceiling ${money(principal)}; ${family.tx[0]}–${family.tx[1]} transactions at ${money(feeRange[0])}–${money(feeRange[1])}. Stop above ${money(feeStop)} fees or ceiling-breaking minimums; bridging unpriced.`, `${feeText} network fees; principal separate`, '5 min within setup'),
      step('Small action', family.action + ' Enforce fee stop.', family.research ? '$0 default; conditional fees' : 'within lifecycle fees', `${family.setup[0]}–${family.setup[1]} min setup, steps 1–3`),
      step('Observe', `Review weekly and day ${reviewDays}; no qualifying period implied. Log lockups; no self-swaps.`, '$0', '5 min per weekly review'),
      step('Test and exit', family.exit + ' Enforce fee stop.', 'within lifecycle fees; service fees unpriced', '5–10 min plus queue'),
      step('Record', 'Log returned principal, shares and fees. Verify eligibility; no launch or reward established.', '$0; claims unpriced', '5 min at close')
    ];
    return { chain, alternatives: chains.filter(c => c !== chain), family: family.label, mode,
      trial_principal: principal, default_principal: family.research || !chain || feeMin > feeStop ? 0 : principal,
      fee_per_tx: feeRange, tx_min: family.tx[0], tx_max: family.tx[1], transaction_budget: family.counts,
      fee_min: feeMin, fee_max: feeMax, fee_stop: feeStop, review_days: reviewDays,
      setup_minutes: family.setup, review_minutes: 5, exit_minutes: [5, 10], log_minutes: 5,
      total_minutes: [family.setup[0] + Math.ceil(reviewDays / 7) * 5 + 10, family.setup[1] + Math.ceil(reviewDays / 7) * 5 + 15],
      steps };
  }

  // Illustrative allocation, not observed eligibility or a launch forecast.
  function farmEconomics(row, plan = row.plan) {
    const hours = plan.total_minutes[1] / 60;
    const principal = plan.default_principal;
    const fees = principal ? plan.fee_max : 0;
    const upside = row.implied_value_usd * 0.01 * Math.min(1, principal / row.tvl_usd);
    const net = row.launch_odds.probability * upside - fees;
    const verdict = !principal ? 'Research only; $0 funded' : fees > plan.fee_stop ? 'Fees exceed stop; observe' : net <= 0 ? 'Costs exceed scenario upside' : 'Conditional surplus; verify eligibility';
    return { hours, principal, fees, upside, net, net_per_hour: net / hours, verdict };
  }

  function rankProtocols(snapshot) {
    const benchmarks = categoryBenchmarks(snapshot.protocols);
    const groups = tokenGroups(snapshot.protocols);
    const watched = new Set(snapshot.watchlist);
    const rows = snapshot.protocols.map(p => {
      const model = valueBreakdown(p, snapshot.as_of, benchmarks);
      const plan = makeFarmPlan(p);
      const growthReason = model.growth_used === null ? 'growth unknown' : model.growth_used >= model.peer_growth ? 'above peer growth' : 'below peer growth';
      const reason = `${growthReason}; capture ×${model.C.toFixed(2)}; ${model.age_days === null ? 'age unknown' : 'age ×' + model.A.toFixed(3)}`;
      const launch_odds = peerOdds(p, snapshot.protocols, groups);
      const row = { ...p, token_status: tokenStatus(p), watchlist: watched.has(p.slug), launch_odds,
        implied_value_usd: model.implied_value_usd, model, plan, rationale: reason,
        farm_steps: plan.steps.map(s => s.text) };
      return { ...row, farm_economics: farmEconomics(row) };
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
    tokenGroups, peerOdds, validationSplit, fitCurve, valueMetrics, oddsMetrics, modelEvidence, rankStability,
    tokenStatus, listingAge, categoryBenchmarks, valueBreakdown, rankProtocols, makeFarmPlan, farmEconomics, validateBoard };
});
