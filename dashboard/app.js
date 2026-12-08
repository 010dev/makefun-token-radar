(function () {
  'use strict';
  const E = window.RadarEngine;
  const DATA = window.RADAR;
  const $ = id => document.getElementById(id);
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const number = n => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const dollars = n => '$' + number(n);
  const compact = n => '$' + (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : number(n));
  const percent = (n, digits = 1) => n === null ? 'Unknown' : (n > 0 ? '+' : '') + n.toFixed(digits) + '%';
  const statusLabel = status => status === 'no-token-recorded' ? 'No token recorded' : 'Token recorded';
  const defaults = { q: '', cohort: 'no-token-recorded', scope: 'all', category: '', chain: '', age: '', min: '', exposure: '', sort: 'value', dir: 'desc', page: 1, selected: '' };
  let state = { ...defaults };
  let filtered = [];
  let benchmarks;
  let lastDetailButton;

  function readHash() {
    const params = new URLSearchParams(location.hash.slice(1));
    state = { ...defaults };
    for (const key of Object.keys(defaults)) if (params.has(key)) state[key] = params.get(key);
    if (!['no-token-recorded', 'token-recorded', 'all'].includes(state.cohort)) state.cohort = defaults.cohort;
    if (!['all', 'watchlist', 'below'].includes(state.scope)) state.scope = 'all';
    if (!['', 'known', 'unknown'].includes(state.age)) state.age = '';
    if (!['', 'product', 'other'].includes(state.exposure)) state.exposure = '';
    if (!['value', 'tvl', 'growth', 'age', 'fee'].includes(state.sort)) state.sort = 'value';
    if (!['asc', 'desc'].includes(state.dir)) state.dir = 'desc';
    if (!Number.isFinite(Number(state.min)) || Number(state.min) < 0) state.min = '';
    state.page = Math.max(1, Math.floor(Number(state.page) || 1));
    for (const key of ['category', 'chain']) if (![...$(key).options].some(o => o.value === state[key])) state[key] = '';
  }

  function writeHash(replace) {
    const params = new URLSearchParams();
    for (const key of Object.keys(defaults)) if (state[key] !== defaults[key]) params.set(key, state[key]);
    const hash = params.size ? '#' + params.toString() : location.pathname + location.search;
    history[replace ? 'replaceState' : 'pushState'](null, '', hash);
  }

  function update(patch, replace) {
    state = { ...state, page: 1, ...patch };
    writeHash(replace);
    syncControls();
    renderRows();
  }

  function syncControls() {
    for (const key of ['q', 'scope', 'category', 'chain', 'age', 'min', 'exposure', 'sort']) $(key).value = state[key];
    $('direction').textContent = state.dir === 'desc' ? '↓' : '↑';
    $('direction').setAttribute('aria-label', 'Sort ' + (state.dir === 'desc' ? 'descending; switch to ascending' : 'ascending; switch to descending'));
    for (const button of $('cohorts').children) button.setAttribute('aria-pressed', String(button.dataset.cohort === state.cohort));
  }

  function metric(row) {
    return { value: row.implied_value_usd, tvl: row.tvl_usd, growth: row.change_7d,
      age: row.model.age_days, fee: row.plan.fee_max }[state.sort];
  }
  function renderRows() {
    const query = state.q.trim().toLowerCase();
    filtered = DATA.rows.filter(r => (state.cohort === 'all' || r.token_status === state.cohort)
      && (!query || (r.name + ' ' + r.slug).toLowerCase().includes(query))
      && (state.scope !== 'watchlist' || r.watchlist) && (state.scope !== 'below' || r.tvl_usd < 50000000)
      && (!state.category || r.category === state.category) && (!state.chain || r.chains.includes(state.chain))
      && (!state.age || (state.age === 'unknown' ? r.model.age_days === null : r.model.age_days !== null))
      && r.tvl_usd >= Number(state.min || 0) * 1000000
      && (!state.exposure || (state.exposure === 'product' ? r.model.C <= 0.30 : r.model.C > 0.30)));
    filtered.sort((a, b) => {
      const x = metric(a), y = metric(b);
      if (x === null && y !== null) return 1;
      if (y === null && x !== null) return -1;
      return (x === null ? 0 : (x - y) * (state.dir === 'asc' ? 1 : -1)) || a.rank - b.rank;
    });
    const pages = Math.max(1, Math.ceil(filtered.length / E.CONSTANTS.pageSize));
    state.page = Math.min(state.page, pages);
    const start = (state.page - 1) * E.CONSTANTS.pageSize;
    const visible = filtered.slice(start, start + E.CONSTANTS.pageSize);
    const maxValue = Math.max(1, ...filtered.map(r => r.implied_value_usd));
    $('rows').replaceChildren();
    for (const r of visible) {
      const tr = node('tr');
      tr.dataset.slug = r.slug;
      tr.dataset.value = r.implied_value_usd;
      tr.append(node('td', '#' + r.rank, 'rank'));
      tr.append(node('td', (r.token_status === 'no-token-recorded' ? 'Launch #' : 'Token #') + r.cohort_rank, 'rank'));
      const identity = node('td');
      const open = node('button', r.name, 'protocol-button');
      open.addEventListener('click', () => { lastDetailButton = open; state.selected = r.slug; writeHash(false); showDetail(); });
      identity.append(open);
      if (r.watchlist) identity.append(node('span', 'W', 'badge'));
      identity.append(node('span', r.rationale, 'reason'));
      identity.title = r.rationale;
      tr.append(identity);
      const value = node('td', undefined, 'numeric');
      const amount = node('span', compact(r.implied_value_usd), 'value');
      amount.title = dollars(r.implied_value_usd) + ' scenario USD';
      const bar = node('div', undefined, 'bar');
      const fill = node('span');
      fill.style.width = (r.implied_value_usd / maxValue * 100) + '%';
      bar.append(fill);
      value.append(amount, bar);
      tr.append(value, node('td', compact(r.tvl_usd), 'numeric'), node('td', percent(r.change_7d), 'numeric ' + (r.change_7d > 0 ? 'up' : 'down')),
        node('td', r.model.age_days === null ? 'Unknown' : number(r.model.age_days) + 'd', 'numeric'));
      const category = node('td', r.category || 'Unknown category');
      category.append(node('span', (r.plan.chain || 'Unknown chain') + (r.plan.alternatives.length ? ' +' + r.plan.alternatives.length : '') + (r.model.C <= 0.30 ? ' · product / custody' : ''), 'secondary'));
      tr.append(category);
      const plan = node('td', r.plan.mode);
      plan.append(node('span', dollars(r.plan.fee_min) + '–' + dollars(r.plan.fee_max) + ' fees · ' + dollars(r.plan.trial_principal) + ' trial ceiling', 'secondary'));
      tr.append(plan);
      $('rows').append(tr);
    }
    $('result-count').textContent = filtered.length + ' records';
    $('result-count').dataset.count = filtered.length;
    $('active-filters').replaceChildren();
    const chips = [state.cohort === 'all' ? 'All token statuses' : statusLabel(state.cohort),
      state.scope === 'below' ? 'Below $50M' : state.scope === 'watchlist' ? 'Watchlist' : '',
      state.category, state.chain, state.age ? state.age + ' age' : '', state.min ? '≥$' + state.min + 'M' : '',
      state.exposure ? (state.exposure === 'product' ? 'Product / custody' : 'Other categories') : '', state.q ? '“' + state.q + '”' : ''];
    for (const chip of chips.filter(Boolean)) $('active-filters').append(node('span', chip, 'chip'));
    $('empty').hidden = filtered.length > 0;
    $('page-label').textContent = `${filtered.length ? start + 1 : 0}–${start + visible.length} of ${filtered.length} · Page ${state.page} / ${pages}`;
    $('previous').disabled = state.page === 1;
    $('next').disabled = state.page === pages;
    document.body.dataset.ready = 'true';
  }

  function factor(parent, title, value, explanation) {
    const row = node('div', undefined, 'factor-row');
    const label = node('div', title);
    label.append(node('small', explanation));
    row.append(label, node('strong', value));
    parent.append(row);
  }

  function showDetail() {
    const r = DATA.rows.find(row => row.slug === state.selected);
    if (!r) { if ($('detail').open) $('detail').close(); return; }
    const calculated = E.valueBreakdown(r, DATA.as_of, benchmarks);
    if (JSON.stringify(calculated) !== JSON.stringify(r.model) || JSON.stringify(E.makeFarmPlan(r)) !== JSON.stringify(r.plan)) throw new Error('Shared engine/data disagreement for ' + r.slug);
    $('detail').dataset.slug = r.slug;
    $('detail-kicker').textContent = `GLOBAL #${r.rank} / ${statusLabel(r.token_status)} / ${r.category || 'Unknown category'}`;
    $('detail-title').textContent = r.name;
    $('detail-body').replaceChildren();
    const model = node('section', undefined, 'model-detail');
    model.append(node('p', 'IMPLIED TOKEN VALUE · SCENARIO USD', 'section-label'));
    const exact = node('div', dollars(r.implied_value_usd), 'exact-value');
    exact.id = 'detail-value';
    exact.dataset.value = r.implied_value_usd;
    model.append(exact, node('p', r.token_status === 'token-recorded' ? 'Token-recorded comparison scenario, not observed market cap.' : 'No token recorded; future launch and eligibility are unverified.', 'detail-intro'));
    const factors = node('div', undefined, 'factor-list');
    factor(factors, 'B · Concave capital base', compact(r.model.B), dollars(r.tvl_usd) + ' TVL; 0.25 × $50M × (TVL / $50M)^0.75');
    factor(factors, 'G · Bounded momentum', '×' + r.model.G.toFixed(3), 'Raw ' + percent(r.change_7d, 4) + ' → used ' + percent(r.model.growth_used, 4) + '; peer ' + percent(r.model.peer_growth, 4) + ' (n=' + r.model.peer_count + '). Normalized absolute / relative: ' + (r.model.absolute === null ? 'unknown' : r.model.absolute.toFixed(3) + ' / ' + r.model.relative.toFixed(3)));
    factor(factors, 'A · Listing-age evidence', '×' + r.model.A.toFixed(3), r.model.age_days === null ? 'Unknown; explicit 0.65 evidence assumption' : number(r.model.age_days) + ' days as of ' + DATA.as_of + '; saturates at 730 days');
    factor(factors, 'C · Category capture', '×' + r.model.C.toFixed(2), r.model.capture_reason);
    factor(factors, 'H · Chain breadth', '×' + r.model.H.toFixed(2), r.model.chain_count + ' unique listed chains; capped at eight');
    model.append(factors);
    const movement = r.cohort_tvl_rank - r.cohort_rank;
    model.append(node('p', `Within ${statusLabel(r.token_status).toLowerCase()}: TVL #${r.cohort_tvl_rank} → value #${r.cohort_rank} (${movement > 0 ? '+' : ''}${movement} places). Global TVL rank #${r.tvl_rank}.`, 'detail-note'));
    model.append(node('div', 'Capture sensitivity · with C = 1: ' + dollars(r.model.without_category) + '. All other inputs unchanged.', 'sensitivity'));
    if (r.change_7d === null) model.append(node('p', 'Missing-growth sensitivity · with G = 1: ' + dollars(r.model.neutral_missing_growth), 'detail-note'));
    model.append(node('p', `Input completeness ${r.model.input_completeness}/4 (growth, age, chains, category), not safety or probability.`, 'detail-note'));
    if (r.model.flags.length) model.append(node('div', r.model.flags.join(' · '), 'flags'));
    model.append(node('p', 'Age is tracking history. TVL may overlap. Supply, revenue, token rights and reward allocations are unknown.', 'detail-note'));
    const plan = node('section', undefined, 'plan-detail');
    plan.id = 'plan-detail';
    $('detail-body').append(model, plan);
    renderPlan(r, E.makeFarmPlan(r, state.chain || undefined));
    if (!$('detail').open) $('detail').showModal();
  }

  function renderPlan(r, plan) {
    const panel = $('plan-detail');
    panel.replaceChildren();
    const top = node('div', undefined, 'plan-top');
    top.append(node('h3', 'A bounded farm plan'), node('span', plan.mode, 'badge caution'));
    panel.append(top, node('p', plan.family + ' · Planning allowances, not observed fees', 'plan-meta'));
    const totals = node('div', undefined, 'plan-totals');
    for (const [label, value] of [['Principal ceiling', dollars(plan.trial_principal)], ['Lifecycle network fees', dollars(plan.fee_min) + '–' + dollars(plan.fee_max)], ['Active time total', plan.total_minutes.join('–') + ' min']]) {
      const cell = node('div');
      cell.append(node('span', label), node('strong', value));
      totals.append(cell);
    }
    panel.append(totals);
    panel.append(node('p', `Default principal ${dollars(plan.default_principal)} · Fee stop ${dollars(plan.fee_stop)} including all quoted charges · Day ${plan.review_days} decision review. Principal can be lost; extra bridge/service fees and waiting time are unpriced.`, 'plan-meta'));
    panel.append(node('p', plan.transaction_budget + '.', 'detail-note'));
    const chainInfo = node('details', undefined, 'chain-options');
    chainInfo.append(node('summary', 'Chosen chain: ' + (plan.chain || 'unknown') + ' · ' + plan.alternatives.length + ' alternatives'));
    chainInfo.append(node('p', plan.alternatives.length ? plan.alternatives.join(' · ') : 'No other chain is listed.'));
    panel.append(chainInfo);
    const controls = node('div', undefined, 'plan-controls');
    const chainLabel = node('label', 'Plan chain');
    const chainSelect = node('select');
    chainSelect.id = 'plan-chain';
    for (const chain of [...new Set(r.chains)].sort()) chainSelect.append(new Option(chain, chain));
    chainSelect.value = plan.chain || '';
    chainSelect.disabled = !r.chains.length;
    chainLabel.append(chainSelect);
    controls.append(chainLabel);
    for (const [id, label, value] of [['fee-low', '$ / tx low', plan.fee_per_tx[0]], ['fee-high', '$ / tx high', plan.fee_per_tx[1]]]) {
      const field = node('label', label);
      const input = node('input');
      input.id = id; input.type = 'number'; input.min = '0'; input.step = '.1'; input.value = value;
      field.append(input); controls.append(field);
    }
    const apply = node('button', 'Recalculate');
    apply.addEventListener('click', () => {
      const low = Number($('fee-low').value), high = Number($('fee-high').value);
      if (!Number.isFinite(low) || !Number.isFinite(high) || low < 0 || high < low) {
        $('fee-high').setCustomValidity('Enter a finite high allowance at least as large as the nonnegative low allowance.');
        $('fee-high').reportValidity(); return;
      }
      renderPlan(r, E.makeFarmPlan(r, chainSelect.value, [low, high]));
    });
    chainSelect.addEventListener('change', () => renderPlan(r, E.makeFarmPlan(r, chainSelect.value)));
    controls.append(apply); panel.append(controls);
    const steps = node('ol', undefined, 'steps');
    for (const step of plan.steps) {
      const item = node('li'); item.dataset.step = step.text;
      item.append(node('h3', step.title), node('p', step.action), node('p', 'Cost: ' + step.cost + '. Time: ' + step.time + '.', 'step-cost'));
      steps.append(item);
    }
    panel.append(steps);
  }

  function formulaPanel() {
    const panel = $('formula-body');
    panel.append(node('pre', 'B = 0.25 × $50,000,000 × (TVL / $50,000,000)^0.75\npeer = n/(n+10) × category median + 10/(n+10) × universe median\ng = clip(raw 7d change, −50, +50); medians use clipped known changes\nabsolute = clip(g, −25, +25)/25; relative = clip(g − peer, −25, +25)/25\nG = exp(0.35 × absolute + 0.25 × relative); unknown → 0.90\nA = 0.65 + 0.35 × sqrt(clip(age days, 0, 730)/730); unknown → 0.65\nH = 1 + 0.04 × min(log2(max(1, unique chains)), 3)\nV = round(clip(B × G × A × C × H, 1, 100,000,000,000,000))'));
    panel.append(node('p', 'Capture C: assumptions, not fitted facts or airdrop probabilities. Details compare C = 1. Token status and watchlist do not change value.'));
    const table = node('table', undefined, 'capture-table');
    const body = node('tbody');
    for (const capture of [...E.CAPTURE_TABLE, { ...E.FALLBACK, categories: ['All other / unknown categories'] }]) {
      const row = node('tr');
      const meaning = node('td', capture.categories.join(', '));
      meaning.append(node('small', capture.reason));
      row.append(node('td', '×' + capture.factor.toFixed(2)), meaning);
      body.append(row);
    }
    table.append(body); panel.append(table);
    panel.append(node('p', `Peers use all ${DATA.counts.total} records; missing changes are excluded. No category samples → universe median (${percent(benchmarks.globalMedian)}); no samples anywhere → 0. Dates use snapshot UTC; future listings use zero days and a flag. No chains → H = 1, execution off.`, 'detail-note'));
    panel.append(node('p', 'No token recorded: both symbol and gecko_id null. Market cap is not a shortcut. Ties use slug ascending. Product / custody means C ≤ 0.30. Plans use $25/$50/$100 ceilings and 7/14/30 day reviews at $50M/$500M TVL thresholds. Fee stop: min($10, 10% of principal). Chain allowances: Arbitrum/Base/Optimism/Polygon/Solana $0.10–$1; Ethereum $3–$15; others $1–$10. Prefer the low-fee class, then lexical order. Actual support and all fees need verification.', 'detail-note'));
  }

  try {
    if (!DATA || !E) throw new Error('Missing generated data or engine. Run main.ts with the snapshot, then open its output dashboard.');
    E.validateBoard(DATA.rows, { protocols: DATA.rows, watchlist: DATA.rows.filter(r => r.watchlist).map(r => r.slug) });
    benchmarks = E.categoryBenchmarks(DATA.rows);
    $('snapshot-date').textContent = 'AS OF ' + DATA.as_of + ' · UTC';
    for (const [value, label] of [[DATA.counts.total, 'protocols assessed'], [DATA.counts.no_token_recorded, 'no token recorded'], [DATA.counts.token_recorded, 'token recorded'], [DATA.counts.watchlist + ' / ' + DATA.counts.watchlist_expected, 'watchlist covered']]) {
      const item = node('div', undefined, 'count'); item.append(node('strong', value), node('span', label)); $('counts').append(item);
    }
    for (const [value, label] of [['no-token-recorded', 'Launch candidates · ' + DATA.counts.no_token_recorded], ['token-recorded', 'Token recorded · ' + DATA.counts.token_recorded], ['all', 'All · ' + DATA.counts.total]]) {
      const button = node('button', label); button.dataset.cohort = value;
      button.addEventListener('click', () => update({ cohort: value })); $('cohorts').append(button);
    }
    for (const key of ['category', 'chain']) {
      const values = [...new Set(DATA.rows.flatMap(r => key === 'category' ? [r.category] : r.chains).filter(Boolean))].sort();
      for (const value of values) $(key).append(new Option(value, value));
    }
    for (const key of ['q', 'min']) $(key).addEventListener('input', () => update({ [key]: $(key).value }, true));
    for (const key of ['scope', 'category', 'chain', 'age', 'exposure', 'sort']) $(key).addEventListener('change', () => update({ [key]: $(key).value }));
    $('direction').addEventListener('click', () => update({ dir: state.dir === 'desc' ? 'asc' : 'desc' }));
    $('reset').addEventListener('click', () => update({ ...defaults }));
    $('previous').addEventListener('click', () => update({ page: state.page - 1 }));
    $('next').addEventListener('click', () => update({ page: state.page + 1 }));
    $('detail-close').addEventListener('click', () => $('detail').close());
    $('detail').addEventListener('close', () => { if (state.selected) { state.selected = ''; writeHash(false); } lastDetailButton?.focus(); });
    $('formula-open').addEventListener('click', () => $('formula').showModal());
    $('formula-close').addEventListener('click', () => $('formula').close());
    window.addEventListener('hashchange', () => { readHash(); syncControls(); renderRows(); showDetail(); });
    formulaPanel();
    readHash(); syncControls(); renderRows(); showDetail();
  } catch (error) {
    $('fatal').hidden = false;
    $('fatal').textContent = error.message;
    document.body.dataset.ready = 'error';
    console.error(error);
  }
})();
