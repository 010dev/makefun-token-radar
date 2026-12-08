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
  const dollars = n => (n < 0 ? '−$' : '$') + number(Math.abs(n));
  const compact = n => '$' + (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : number(n));
  const percent = (n, digits = 1) => n === null ? 'Unknown' : (n > 0 ? '+' : '') + n.toFixed(digits) + '%';
  const statusLabel = status => status === 'no-token-recorded' ? 'No token recorded' : 'Token recorded';
  const defaults = { q: '', cohort: 'no-token-recorded', scope: 'all', category: '', chain: '', min: '', sort: 'value', dir: 'desc', page: 1, selected: '' };
  let state = { ...defaults };
  let filtered = [];
  let lastDetailButton;
  const compared = new Set();
  const farmAssumptions = 'Net/h = (peer odds × value × 1% × min(1, P/TVL) − fees) / hours. Default P ≤ ceiling; upper fees/time (unfunded $0 fees). Assumes 1% reward pool, pro-rata TVL, principal returned. Omits service/bridge/claim fees, slippage, losses, opportunity cost. Status odds ≠ launch odds.';

  function readHash() {
    const params = new URLSearchParams(location.hash.slice(1));
    state = { ...defaults };
    for (const key of Object.keys(defaults)) if (params.has(key)) state[key] = params.get(key);
    if (!['no-token-recorded', 'token-recorded', 'all'].includes(state.cohort)) state.cohort = defaults.cohort;
    if (!['all', 'watchlist', 'below', 'funded'].includes(state.scope)) state.scope = 'all';
    if (!['value', 'tvl', 'growth', 'age', 'fee', 'net'].includes(state.sort)) state.sort = 'value';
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
    for (const key of ['q', 'scope', 'category', 'chain', 'min', 'sort']) $(key).value = state[key];
    $('direction').textContent = state.dir === 'desc' ? '↓' : '↑';
    $('direction').setAttribute('aria-label', state.dir + '; reverse sort');
    for (const button of $('cohorts').children) button.setAttribute('aria-pressed', String(button.dataset.cohort === state.cohort));
  }

  function metric(row) {
    return { value: row.implied_value_usd, tvl: row.tvl_usd, growth: row.change_7d,
      age: row.model.age_days, fee: row.plan.fee_max, net: row.farm_economics.net_per_hour }[state.sort];
  }
  function renderRows() {
    const query = state.q.trim().toLowerCase();
    filtered = DATA.rows.filter(r => (state.cohort === 'all' || r.token_status === state.cohort)
      && (!query || (r.name + ' ' + r.slug).toLowerCase().includes(query))
      && (state.scope !== 'watchlist' || r.watchlist) && (state.scope !== 'below' || r.tvl_usd < 50000000)
      && (state.scope !== 'funded' || r.farm_economics.principal > 0)
      && (!state.category || r.category === state.category) && (!state.chain || r.chains.includes(state.chain))
      && r.tvl_usd >= Number(state.min || 0) * 1000000);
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
      if (r.token_status === 'no-token-recorded') {
        const add = node('button', compared.has(r.slug) ? 'Remove' : '+ Compare', 'compare-button');
        add.disabled = compared.size === 3 && !compared.has(r.slug);
        add.setAttribute('aria-label', (compared.has(r.slug) ? 'Remove ' : 'Compare ') + r.name);
        add.setAttribute('aria-pressed', String(compared.has(r.slug)));
        add.addEventListener('click', () => {
          compared.has(r.slug) ? compared.delete(r.slug) : compared.add(r.slug);
          $('compare').open = true; renderComparison(); renderRows();
        });
        identity.append(add);
      }
      identity.append(node('span', r.rationale, 'reason'));
      identity.title = r.rationale;
      tr.append(identity);
      const value = node('td', undefined, 'numeric');
      const amount = node('span', compact(r.implied_value_usd), 'value');
      amount.title = dollars(r.implied_value_usd) + ' scenario USD';
      value.append(amount);
      tr.append(value, node('td', compact(r.tvl_usd), 'numeric'), node('td', percent(r.change_7d), 'numeric ' + (r.change_7d > 0 ? 'up' : 'down')),
        node('td', r.model.age_days === null ? 'Unknown' : number(r.model.age_days) + 'd', 'numeric'));
      const category = node('td', r.category || 'Unknown category');
      category.append(node('span', (r.plan.chain || 'Unknown chain') + (r.plan.alternatives.length ? ' +' + r.plan.alternatives.length : '') + (r.model.C <= 0.30 ? ' · product / custody' : ''), 'secondary'));
      tr.append(category);
      const plan = node('td', r.plan.mode);
      plan.append(node('span', dollars(r.plan.fee_min) + '–' + dollars(r.plan.fee_max) + ' fees · ' + dollars(r.plan.trial_principal) + ' trial ceiling', 'secondary'));
      const economics = E.farmEconomics(r);
      const badge = node('span', dollars(economics.net_per_hour) + '/h net · scenario', 'secondary');
      badge.title = economics.verdict + '. ' + farmAssumptions;
      plan.append(badge);
      tr.append(plan);
      $('rows').append(tr);
    }
    $('result-count').textContent = filtered.length + ' records';
    $('result-count').dataset.count = filtered.length;
    $('empty').hidden = filtered.length > 0;
    $('page-label').textContent = `${filtered.length ? start + 1 : 0}–${start + visible.length} of ${filtered.length} · Page ${state.page} / ${pages}`;
    $('previous').disabled = state.page === 1;
    $('next').disabled = state.page === pages;
    document.body.dataset.ready = 'true';
  }

  function leastLossPanel() {
    const candidates = DATA.rows.filter(r => r.token_status === 'no-token-recorded');
    const funded = candidates.filter(r => r.farm_economics.principal > 0)
      .sort((a, b) => b.farm_economics.net_per_hour - a.farm_economics.net_per_hour || a.rank - b.rank);
    const pick = funded[0], panel = $('least-loss');
    if (pick) {
      const e = pick.farm_economics;
      panel.append(node('strong', `${pick.name} — least loss: ${dollars(e.net_per_hour)}/h. ${e.verdict}.`));
    }
    panel.append(node('p', `All funded farms lose money at the $100 trial ceiling. Pick: smallest funded loss. ${candidates.length - funded.length} research-only: $0 funded / $0/h. Net/h ties: global rank.`));
  }

  function renderComparison() {
    const panel = $('comparison');
    panel.replaceChildren();
    for (const slug of compared) {
      const r = DATA.rows.find(row => row.slug === slug), e = E.farmEconomics(r);
      const card = node('section');
      card.append(node('h3', r.name), node('p', `Launch #${r.cohort_rank} · ${r.category} · ${r.plan.chain || 'Unknown chain'}`));
      for (const [label, value] of [['Scenario value', compact(r.implied_value_usd)], ['Peer status odds', number(100 * r.launch_odds.probability) + '%'],
        ['Funded / ceiling', dollars(e.principal) + ' / ' + dollars(r.plan.trial_principal)], ['Hours / fees', number(e.hours) + 'h / ' + dollars(e.fees)],
        ['Scenario net / hour', dollars(e.net) + ' / ' + dollars(e.net_per_hour)]]) card.append(node('p', label + ': ' + value));
      card.append(node('strong', e.verdict));
      const remove = node('button', 'Remove ' + r.name);
      remove.addEventListener('click', () => { compared.delete(slug); renderComparison(); renderRows(); });
      card.append(remove); panel.append(card);
    }
    panel.append(node('p', farmAssumptions, 'comparison-note'));
  }

  function showDetail() {
    const r = DATA.rows.find(row => row.slug === state.selected);
    if (!r) { if ($('detail').open) $('detail').close(); return; }
    $('detail').dataset.slug = r.slug;
    $('detail-kicker').textContent = `GLOBAL #${r.rank} / ${statusLabel(r.token_status)} / ${r.category || 'Unknown category'}`;
    $('detail-title').textContent = r.name;
    $('detail-body').replaceChildren();
    const model = node('section', undefined, 'model-detail');
    model.append(node('p', 'IMPLIED TOKEN VALUE · SCENARIO USD', 'section-label'));
    const exact = node('div', dollars(r.implied_value_usd), 'exact-value');
    exact.id = 'detail-value';
    exact.dataset.value = r.implied_value_usd;
    model.append(exact);
    for (const [key, label] of [['B', 'Capital base'], ['G', 'Momentum'], ['A', 'Listing age'], ['C', 'Category capture'], ['H', 'Chain breadth']]) {
      model.append(node('p', `${key} · ${label}: ${key === 'B' ? compact(r.model.B) : '×' + r.model[key].toFixed(3)}`, 'factor-row'));
    }
    model.append(node('p', r.model.capture_reason, 'detail-note'));
    const o = r.launch_odds;
    model.append(node('p', `Peer status odds ${(100 * o.probability).toFixed(1)}% · base ${o.tokens}/${o.n}; momentum ${o.momentum_tokens}/${o.momentum_n}; prior ${(100 * o.prior).toFixed(1)}%.`, 'factor-row'));
    model.append(node('p', `Cohort TVL #${r.cohort_tvl_rank} → value #${r.cohort_rank}`, 'detail-note'));
    if (r.model.flags.length) model.append(node('div', r.model.flags.join(' · '), 'flags'));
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
    panel.append(top, node('p', plan.family + ' · Assumed fees', 'plan-meta'));
    const totals = node('div', undefined, 'plan-totals');
    for (const [label, value] of [['Ceiling', dollars(plan.trial_principal)], ['Network fees', dollars(plan.fee_min) + '–' + dollars(plan.fee_max)], ['Active time', plan.total_minutes.join('–') + ' min']]) {
      const cell = node('div');
      cell.append(node('span', label), node('strong', value));
      totals.append(cell);
    }
    panel.append(totals);
    const e = E.farmEconomics(r, plan);
    panel.append(node('strong', `${dollars(e.net_per_hour)}/h · ${dollars(e.net)} net · scenario illustration`));
    panel.append(node('p', `${e.verdict}. ${number(e.hours)}h; ${dollars(e.fees)} fees; ${(r.launch_odds.probability * 100).toFixed(2)}% peer odds; ${dollars(e.upside)} unweighted reward slice.`, 'plan-meta'));
    const assumptions = node('details');
    assumptions.append(node('summary', 'Farm arithmetic & assumptions'), node('p', farmAssumptions));
    panel.append(assumptions);
    panel.append(node('p', `Funded ${dollars(plan.default_principal)} · Stop ${dollars(plan.fee_stop)} fees · Day ${plan.review_days} review. Principal at risk.`, 'plan-meta'));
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
        $('fee-high').setCustomValidity('Require 0 ≤ low ≤ high, finite.');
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
    panel.append(node('pre', 'B = 0.25 × $50M × (TVL/$50M)^0.75\npeer = (n × category median + 10 × global median)/(n+10)\ng = clip(7d change, −50, 50); medians use g\nabsolute = clip(g, −25, 25)/25; relative = clip(g−peer, −25, 25)/25\nG = exp(0.35 × absolute + 0.25 × relative); unknown → 0.90\nA = 0.65 + 0.35 × sqrt(clip(age, 0, 730)/730); unknown → 0.65\nH = 1 + 0.04 × min(log2(max(1, chains)), 3)\nV = round(clip(B × G × A × C × H, 1, 10^14))'));
  }

  function evidencePanel() {
    const evidence = E.modelEvidence(DATA.rows, DATA.as_of);
    if (JSON.stringify(evidence) !== JSON.stringify(DATA.validation)) throw new Error('Validation/data disagreement');
    const fmt = n => n === null ? 'n/a' : n.toFixed(3);
    for (const [key, label] of [['hash', 'Grouped holdout'], ['listing', 'Later listings']]) {
      const v = evidence[key];
      const cell = node('div');
      cell.append(node('strong', `${label} · fit ${v.fit} / test ${v.test}`));
      cell.append(node('p', `Positive caps ${v.cap_fit}/${v.cap_test} · fitted size ρ ${fmt(v.fitted.rho)}, log error ${fmt(v.fitted.log_error)} · scenario ρ ${fmt(v.scenario.rho)}, error ${fmt(v.scenario.log_error)}`));
      cell.append(node('p', `Peer AUC ${fmt(v.odds.auc)} · Brier ${fmt(v.odds.brier)} (constant prior ${fmt(v.odds.baseline_brier)})`));
      if (v.cap_test < 10) cell.append(node('p', 'Sparse value test.', 'caution'));
      $('evidence-metrics').append(cell);
      if (v.cutoff) $('evidence-method').append(node('p', `Cutoff ${v.cutoff}: latest group date; ${v.excluded} undated excluded.`));
    }
    const method = $('evidence-method');
    method.append(node('p', 'Token groups: FNV-1a(min slug)%4=0 test. Listing: 75% fit, ties test; not historical. OLS ln(cap) ~ ln(TVL), cap>0. ρ: Spearman; error: median |ln(pred/actual)|. Cap/survival bias.'));
    method.append(node('p', 'Ranks: 200 token-group draws, seed 4; growth medians only. Stability ≠ launch odds.'));
    method.append(node('p', evidence.stability.top.map(r => `${r.slug} #${r.rank}: ${r.low}–${r.high}`).join(' · ')));
  }

  try {
    if (!DATA || !E) throw new Error('Run main.ts; open its dashboard.');
    E.validateBoard(DATA.rows, { protocols: DATA.rows, watchlist: DATA.rows.filter(r => r.watchlist).map(r => r.slug) });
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
    for (const key of ['scope', 'category', 'chain', 'sort']) $(key).addEventListener('change', () => update({ [key]: $(key).value,
      dir: key === 'sort' && $('sort').value === 'net' ? 'desc' : state.dir }));
    $('direction').addEventListener('click', () => update({ dir: state.dir === 'desc' ? 'asc' : 'desc' }));
    $('reset').addEventListener('click', () => update({ ...defaults }));
    $('previous').addEventListener('click', () => update({ page: state.page - 1 }));
    $('next').addEventListener('click', () => update({ page: state.page + 1 }));
    $('detail-close').addEventListener('click', () => $('detail').close());
    $('detail').addEventListener('close', () => { if (state.selected) { state.selected = ''; writeHash(false); } lastDetailButton?.focus(); });
    $('formula-open').addEventListener('click', () => $('formula').showModal());
    $('formula-close').addEventListener('click', () => $('formula').close());
    window.addEventListener('hashchange', () => { readHash(); syncControls(); renderRows(); showDetail(); });
    formulaPanel(); evidencePanel(); leastLossPanel(); renderComparison();
    readHash(); syncControls(); renderRows(); showDetail();
  } catch (error) {
    $('fatal').hidden = false;
    $('fatal').textContent = error.message;
    document.body.dataset.ready = 'error';
    console.error(error);
  }
})();
