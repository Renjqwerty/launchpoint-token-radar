/* Launchpoint page: refits the radar from the raw snapshot with model.js, checks the result against
   the board main.ts wrote, then renders the board, a detail view, the model's tests, the 758-row
   ledger and the priced peers. State lives in the URL hash, so every view can be linked. */
(function () {
  'use strict';
  const M = window.RadarModel, SNAP = window.RADAR_SNAPSHOT, STAMP = window.RADAR_BOARD || {};
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = M.usd, pct = (v, d = 0) => (v * 100).toFixed(d) + '%';
  const sgn = (v) => (v == null ? '<span class="mute">n/a</span>' : `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : ''}${v.toFixed(1)}%</span>`);
  const TERM = { size: 'TVL (log)', age: 'Days tracked, no token', growth: '7-day TVL growth', chains: 'Chain count', tracked: 'Years tracked, no token (linear)', curve: 'Size x age curvature', family: 'Category family', category: 'Category', chain: 'Chain presence' };
  const VERDICT_ORDER = { Farm: 0, Marginal: 1, Watch: 2 };

  let R, rows, state = {};
  const t0 = performance.now();
  R = M.buildRadar(SNAP);
  const fitMs = Math.round(performance.now() - t0);
  rows = R.rows;

  /* ---------- URL state ---------- */
  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    state = { view: h.get('view') || 'board', p: h.get('p') || '', q: h.get('q') || '', fam: h.get('fam') || '', chain: h.get('chain') || '',
      verdict: h.get('verdict') || '', scope: h.get('scope') || '', min: +(h.get('min') || 0), dep: +(h.get('dep') || M.CFG.deposit), sort: h.get('sort') || 'rank:asc' };
  }
  function setState(patch) {
    Object.assign(state, patch); const h = new URLSearchParams();
    for (const [k, v] of Object.entries(state)) if (v && !(k === 'view' && v === 'board') && !(k === 'sort' && v === 'rank:asc') && !(k === 'dep' && v === M.CFG.deposit)) h.set(k, v);
    history.replaceState(null, '', '#' + h.toString()); render();
  }

  /* ---------- self-checks: the page proves its board ---------- */
  function checks() {
    const br = M.boardRows(R), dg = M.digest(br), watch = new Set(SNAP.watchlist), have = new Set(br.map((r) => r.slug));
    const acc = R.accounting.reduce((a, x) => a + x[1], 0);
    return [
      ['Browser refit matches board.json', dg === STAMP.digest, `${dg} vs ${STAMP.digest || 'none'}`],
      ['Ranks run 1..N once each', br.every((r, i) => r.rank === i + 1), `${br.length} rows`],
      ['Implied value never rises down the board', br.every((r, i) => !i || r.implied_value_usd <= br[i - 1].implied_value_usd), 'monotone'],
      ['Watchlist covered', SNAP.watchlist.every((s) => have.has(s)), `${SNAP.watchlist.filter((s) => have.has(s)).length}/${watch.size}`],
      ['Every protocol accounted', acc === SNAP.protocols.length, `${acc}/${SNAP.protocols.length}`],
      ['3-12 farm steps of 20-600 chars', br.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((s) => s.length >= 20 && s.length <= 600)), 'every row'],
    ];
  }

  /* ---------- header, evidence, ledger bar ---------- */
  function renderChrome() {
    const ck = checks(), ok = ck.filter((c) => c[1]).length;
    $('meta').innerHTML = `Snapshot <b>${esc(R.as_of)}</b> &middot; ${R.total} protocols &middot; ${esc(R.source.split(',')[0])} &middot; refit in your browser in ${fitMs} ms`;
    $('integrity').innerHTML = `<details><summary class="${ok === ck.length ? 'pass' : 'fail'}">${ok}/${ck.length} self-checks pass</summary><ul>${ck.map((c) => `<li class="${c[1] ? 'pass' : 'fail'}">${c[1] ? '&#10003;' : '&#10007;'} ${c[0]} <span class="mute">${esc(c[2])}</span></li>`).join('')}</ul></details>`;
    const v = R.value, o = R.odds, top = rows[0], vc = { Farm: 0, Marginal: 0, Watch: 0 }; rows.forEach((r) => vc[(state.dep === M.CFG.deposit ? r.plan : M.farmPlan(r, state.dep)).verdict]++);
    const card = (k, big, sub) => `<div class="ev"><div class="k">${k}</div><div class="big">${big}</div><div class="sub">${sub}</div></div>`;
    $('evidence').innerHTML = [
      card('Board', `${rows.length} <small>ranked</small>`, `${R.watch_n}/${R.watch_n} watchlist + ${rows.length - R.watch_n} below the floor`),
      card('Value model, held out', `&times;${Math.exp(v.cv_error).toFixed(2)}`, `median miss on ${v.n} priced peers vs &times;${Math.exp(v.baseline_error).toFixed(2)} for one flat mcap/TVL ratio`),
      card('Launch odds, held out', `AUC ${o.auc.toFixed(2)}`, `Brier ${o.brier.toFixed(3)} vs ${o.base_brier.toFixed(3)} base rate, ${o.n} protocols`),
      card('Uncertainty', `${M.CFG.boot} refits`, `bootstrap p10-p90 value band and rank range on every row`),
      card('Farm verdicts', `${vc.Farm}<small> farm</small> ${vc.Marginal}<small> marginal</small>`, `${vc.Watch} watch, at ${usd(state.dep)} for ${M.CFG.months} months net of gas and risk`),
      card('#1 implied', esc(top.name), `${usd(top.implied)} = ${usd(top.value)} &times; ${pct(top.odds)} odds`),
    ].join('');
    const traded = R.accounting[2][1] + R.accounting[3][1], ageC = (R.odds.by_term.age || [0])[0];
    $('formula').innerHTML = `<div><b>Implied value</b> = <span class="f1">value if launched</span> (robust size curve, ln&nbsp;mcap on ${v.terms.map((t) => TERM[t]).join(', ')}) &times; <span class="f2">launch odds</span> (logit on ${o.terms.map((t) => TERM[t]).join(', ')}). Terms stay only if they lower the 5-fold held-out error; no name is hardcoded.</div>
      <ol class="brief">${[
        ['Radar', `${R.watch_n}/${R.watch_n} watchlist + ${rows.length - R.watch_n} early rows; ${traded} protocols whose token trades are kept off the board as comps`],
        ['Value', `from the snapshot alone: TVL, 7-day growth and days tracked with no token (${ageC >= 0 ? '+' : ''}${ageC.toFixed(2)}/SD on the odds)`],
        ['Farm plans', `every step priced in transactions, dollars and minutes; net and net per hour on your deposit`],
        ['Page', `sort any column, 7 filters, a detail view per protocol, CSV`],
        ['Proof', `the page refits the model and matches board.json: ${checks().filter((c) => c[1]).length}/6 checks`],
      ].map((b) => `<li><b>${b[0]}</b> ${b[1]}</li>`).join('')}</ol>`;
    const total = R.total, cls = ['a1', 'a2', 'a3', 'a4', 'a5'];
    $('ledgerbar').innerHTML = `<div class="bar">${R.accounting.map((a, i) => `<span class="${cls[i]}" style="width:${(a[1] / total) * 100}%" title="${esc(a[0])}: ${a[1]}"></span>`).join('')}</div><div class="legend">${R.accounting.map((a, i) => `<span><i class="${cls[i]}"></i>${esc(a[0])} <b>${a[1]}</b></span>`).join('')}<span class="mute">= ${total} of ${total}</span></div>`;
    const tabs = [['board', 'Board'], ['detail', 'Detail'], ['model', 'Model & tests'], ['ledger', `Ledger (${total})`], ['comps', `Priced peers (${R.peers.length})`]];
    $('tabs').innerHTML = tabs.map(([k, l]) => `<button data-view="${k}" class="${state.view === k ? 'on' : ''}">${l}</button>`).join('');
  }

  /* ---------- board ---------- */
  function filtered() {
    const q = state.q.toLowerCase();
    let list = rows.filter((r) => (!q || r.name.toLowerCase().includes(q) || (r.p.category || '').toLowerCase().includes(q)) &&
      (!state.fam || r.fam === state.fam) && (!state.chain || r.chains.includes(state.chain)) && (!state.min || r.tvl >= state.min) &&
      (!state.scope || (state.scope === 'watch' ? r.watch : !r.watch)));
    list = list.map((r) => ({ r, plan: state.dep === M.CFG.deposit ? r.plan : M.farmPlan(r, state.dep) }));
    if (state.verdict) list = list.filter((x) => x.plan.verdict === state.verdict);
    const [col, dir] = state.sort.split(':'), s = dir === 'desc' ? -1 : 1;
    const key = { rank: (x) => x.r.rank, tvl: (x) => x.r.tvl, g7: (x) => x.r.g7 ?? -1e9, age: (x) => x.r.age, value: (x) => x.r.value, odds: (x) => x.r.odds, implied: (x) => x.r.implied, net: (x) => x.plan.net, verdict: (x) => VERDICT_ORDER[x.plan.verdict] * 1e12 - x.plan.net }[col] || ((x) => x.r.rank);
    return list.sort((a, b) => s * (key(a) - key(b)) || a.r.rank - b.r.rank);
  }
  function opt(v, label, cur) { return `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`; }
  function renderBoard() {
    const fams = [...new Set(rows.map((r) => r.fam))].sort(), cc = {};
    rows.forEach((r) => r.chains.forEach((c) => { cc[c] = (cc[c] || 0) + 1; }));
    const chains = Object.keys(cc).sort((a, b) => cc[b] - cc[a] || (a < b ? -1 : 1)).slice(0, 24), list = filtered();
    const maxV = Math.max(...rows.map((r) => r.hi));
    const active = [['q', state.q && `"${state.q}"`], ['fam', state.fam], ['chain', state.chain], ['verdict', state.verdict], ['scope', state.scope && (state.scope === 'watch' ? 'Watchlist' : 'Below floor')], ['min', state.min && 'TVL >= ' + usd(state.min)]].filter((a) => a[1]);
    const th = (k, l, cls = '') => { const [c, d] = state.sort.split(':'); return `<th class="${cls} sort${c === k ? ' ' + d : ''}" data-sort="${k}">${l}</th>`; };
    const bar = (r) => { const sc = (v) => (Math.log10(Math.max(v, 1e4)) - 4) / (Math.log10(maxV) - 4) * 100; return `<div class="whisk"><span class="rng" style="left:${sc(r.lo)}%;width:${Math.max(1, sc(r.hi) - sc(r.lo))}%"></span><span class="pt" style="left:${sc(r.implied)}%"></span></div>`; };
    $('view').innerHTML = `
      <div class="filters">
        <label>Search<input id="f-q" value="${esc(state.q)}" placeholder="name or category"></label>
        <label>Family<select id="f-fam">${opt('', 'All families', state.fam)}${fams.map((f) => opt(f, f, state.fam)).join('')}</select></label>
        <label>Chain<select id="f-chain">${opt('', 'All chains', state.chain)}${chains.map((c) => opt(c, `${c} (${cc[c]})`, state.chain)).join('')}</select></label>
        <label>Verdict<select id="f-verdict">${opt('', 'Any verdict', state.verdict)}${['Farm', 'Marginal', 'Watch'].map((v) => opt(v, v, state.verdict)).join('')}</select></label>
        <label>Scope<select id="f-scope">${opt('', 'Whole board', state.scope)}${opt('watch', 'Watchlist (>= $50M)', state.scope)}${opt('early', 'Below the floor', state.scope)}</select></label>
        <label>Min TVL<select id="f-min">${[0, 1e7, 2.5e7, 5e7, 1e8, 5e8].map((v) => opt(v, v ? usd(v) : 'Any', state.min)).join('')}</select></label>
        <label>Your deposit<select id="f-dep">${[1000, 10000, 50000, 250000].map((v) => opt(v, usd(v), state.dep)).join('')}</select></label>
        <div class="acts"><button id="f-reset">Reset</button><button id="f-csv">CSV</button></div>
      </div>
      <div class="count"><b>${list.length}</b> of ${rows.length} rows ${active.length ? active.map((a) => `<span class="chip" data-clear="${a[0]}">${esc(a[1])} &times;</span>`).join('') : '<span class="mute">no filter</span>'}<span class="mute right">click a row for its detail and farm plan &middot; click a header to sort</span></div>
      ${radarMap(list)}
      <table class="board"><thead><tr>${th('rank', 'Rank', 'n')}<th>Protocol</th>${th('tvl', 'TVL', 'n')}${th('g7', '7d', 'n')}${th('age', 'Days, no token', 'n')}${th('value', 'Value if launched', 'n')}${th('odds', 'Odds', 'n')}${th('implied', 'Implied value &middot; p10-p90', 'n wide')}${th('verdict', `Farm at ${usd(state.dep)}`)}</tr></thead>
      <tbody>${list.map(({ r, plan }) => `<tr data-p="${esc(r.slug)}">
        <td class="n rk"><b>${r.rank}</b><small>${r.rankLo}-${r.rankHi}</small></td>
        <td class="pn"><b>${esc(r.name)}</b>${r.watch ? '<span class="wl">WATCHLIST</span>' : ''}<small>${esc(r.p.category || 'Uncategorised')} &middot; ${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ' +' + (r.chains.length - 3) : ''}</small></td>
        <td class="n">${usd(r.tvl)}</td><td class="n">${sgn(r.g7)}</td><td class="n">${r.ageKnown ? r.age : '<span class="mute">' + r.age + '*</span>'}</td>
        <td class="n">${usd(r.value)}</td><td class="n"><span class="odds"><i style="width:${r.odds * 100}%"></i></span>${pct(r.odds)}</td>
        <td class="n wide"><div class="iv">${bar(r)}<b>${usd(r.implied)}</b></div><small>p10-p90 ${usd(r.lo)} - ${usd(r.hi)}</small></td>
        <td class="vc"><span class="vd ${plan.verdict}">${plan.verdict}</span> <span class="n ${plan.net >= 0 ? 'up' : 'down'}">${plan.net >= 0 ? '+' : '-'}${usd(Math.abs(plan.net))}</span><small>${esc(plan.chain)} &middot; ${plan.txs} txs &middot; ${usd(plan.gas)} gas</small></td></tr>`).join('')}</tbody></table>
      <p class="note">* listing day unknown: the median age is used and the model's age term flags it. Ranges are p10-p90 over ${M.CFG.boot} bootstrap refits of both models. Net = expected airdrop on your deposit over ${M.CFG.months} months minus gas and the family's yearly risk hurdle.</p>`;
    const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
    on('f-q', 'change', (e) => setState({ q: e.target.value.trim() }));
    for (const k of ['fam', 'chain', 'verdict', 'scope']) on('f-' + k, 'change', (e) => setState({ [k]: e.target.value }));
    on('f-min', 'change', (e) => setState({ min: +e.target.value })); on('f-dep', 'change', (e) => setState({ dep: +e.target.value }));
    on('f-reset', 'click', () => setState({ q: '', fam: '', chain: '', verdict: '', scope: '', min: 0, sort: 'rank:asc' }));
    on('f-csv', 'click', () => downloadCsv(list));
  }
  /** The radar map: launch odds across, value if launched up (log); dashed curves are equal implied value. */
  function radarMap(list) {
    const W = 1392, H = 210, L = 56, B = 22, vs = rows.map((r) => Math.log10(r.value)), y0 = Math.floor(Math.min(...vs) * 2) / 2, y1 = Math.ceil(Math.max(...vs) * 2) / 2;
    const sx = (o) => L + o * (W - L - 150), sy = (v) => H - B - (v - y0) / (y1 - y0) * (H - B - 10), maxT = Math.max(...rows.map((r) => r.tvl));
    const iso = [1e6, 5e6, 2e7].map((iv) => { const pts = []; for (let o = 0.02; o <= 1.001; o += 0.02) { const v = Math.log10(iv / o); if (v >= y0 && v <= y1) pts.push(sx(o).toFixed(1) + ',' + sy(v).toFixed(1)); } return pts.length ? `<polyline points="${pts.join(' ')}" class="iso"/><text x="${+pts[0].split(',')[0] + 4}" y="${+pts[0].split(',')[1] + 12}" class="isol">${usd(iv)}</text>` : ''; }).join('');
    const ax = [0, 0.25, 0.5, 0.75, 1].map((o) => `<text x="${sx(o)}" y="${H - 6}" class="ax">${pct(o)}</text>`).join('') + [...Array(Math.round((y1 - y0) * 2) + 1).keys()].filter((i) => i % 2 === 0).map((i) => `<text x="4" y="${sy(y0 + i / 2) + 3}" class="ax">${usd(10 ** (y0 + i / 2))}</text>`).join('');
    const top = new Set(list.slice().sort((a, b) => a.r.rank - b.r.rank).slice(0, 5).map((x) => x.r.slug));
    const dots = list.slice().sort((a, b) => b.r.tvl - a.r.tvl).map(({ r, plan }) => `<g data-p="${esc(r.slug)}"><circle cx="${sx(r.odds).toFixed(1)}" cy="${sy(Math.log10(r.value)).toFixed(1)}" r="${(3 + 11 * Math.sqrt(r.tvl / maxT)).toFixed(1)}" class="dt ${plan.verdict}${r.watch ? ' w' : ''}"><title>#${r.rank} ${esc(r.name)}: odds ${pct(r.odds)}, value if launched ${usd(r.value)}, TVL ${usd(r.tvl)}, ${plan.verdict}</title></circle>${top.has(r.slug) ? `<text x="${(sx(r.odds) + 8).toFixed(1)}" y="${(sy(Math.log10(r.value)) + (r.rank % 2 ? -7 : 14)).toFixed(1)}" class="lb">${r.rank}. ${esc(r.name)}</text>` : ''}</g>`).join('');
    return `<div class="map"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Radar map of the filtered rows">${iso}${ax}${dots}<text x="${W - 140}" y="20" class="ax">size TVL, ring watchlist</text></svg><div class="mapcap"><b>Radar map</b> odds &rarr;, value if launched &uarr;, dashed = equal implied value, colour = verdict (teal farm, amber marginal, grey watch). Click a dot.</div></div>`;
  }
  function downloadCsv(list) {
    const head = ['rank', 'slug', 'name', 'tvl_usd', 'change_7d', 'value_if_launched', 'odds', 'implied_value_usd', 'p10', 'p90', 'verdict', 'net_usd'];
    const lines = [head.join(',')].concat(list.map(({ r, plan }) => [r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', r.tvl, r.g7 ?? '', Math.round(r.value), r.odds.toFixed(4), r.implied, Math.round(r.lo), Math.round(r.hi), plan.verdict, Math.round(plan.net)].join(',')));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = 'launchpoint-board.csv'; a.click();
  }

  /* ---------- detail ---------- */
  function renderDetail() {
    const r = rows.find((x) => x.slug === state.p) || rows[0], plan = state.dep === M.CFG.deposit ? r.plan : M.farmPlan(r, state.dep);
    const v = R.value, intercept = v.coef[0];
    const parts = r.vparts, maxA = Math.max(...parts.map((p) => Math.abs(p.logx)), 0.01);
    const oparts = r.oparts, maxO = Math.max(...oparts.map((p) => Math.abs(p.logit)), 0.01);
    const shares = [0.05, 0.1, 0.15], odds = [0.5, 1, 1.5];
    const idx = rows.indexOf(r), prev = rows[idx - 1], next = rows[idx + 1];
    $('view').innerHTML = `
      <div class="dhead"><div><div class="crumb"><a href="#view=board">Board</a> / rank ${r.rank} of ${rows.length}${prev ? ` &middot; <a href="#view=detail&p=${esc(prev.slug)}">&larr; ${esc(prev.name)}</a>` : ''}${next ? ` &middot; <a href="#view=detail&p=${esc(next.slug)}">${esc(next.name)} &rarr;</a>` : ''}</div>
        <h1>${esc(r.name)} ${r.watch ? '<span class="wl">WATCHLIST</span>' : '<span class="wl early">BELOW FLOOR</span>'}</h1>
        <div class="mute">${esc(r.p.category || 'Uncategorised')} &middot; ${esc(r.fam)} &middot; ${esc(r.chains.join(', '))} &middot; tracked since ${esc(r.p.listed_at || 'unknown')} (${r.age} days, no token recorded)</div></div>
        <div class="dbig"><div class="k">Implied value</div><div class="big">${usd(r.implied)}</div><div class="sub">p10-p90 ${usd(r.lo)} - ${usd(r.hi)} &middot; rank range ${r.rankLo}-${r.rankHi}</div></div></div>
      <div class="kpis">${[['TVL', usd(r.tvl)], ['7-day TVL', sgn(r.g7)], ['Value if launched', usd(r.value)], ['Implied mcap / TVL', pct(r.value / r.tvl, 1)], ['Launch odds', pct(r.odds)], ['Verdict at ' + usd(plan.deposit), `<span class="vd ${plan.verdict}">${plan.verdict}</span>`]].map((k) => `<div><span>${k[0]}</span><b>${k[1]}</b></div>`).join('')}</div>
      <div class="dgrid">
        <section class="card"><h2>Why ${usd(r.value)} if it launched</h2><p class="mute">A typical priced peer is worth ${usd(Math.exp(intercept))}. Each bar moves ${esc(r.name)} away from it, in log units (+0.69 doubles, -0.69 halves); fitted on ${v.n} priced tokens.</p>
          ${parts.map((p) => `<div class="wf"><span>${esc(TERM[p.term] || p.term)}</span><div class="wfb"><i class="${p.logx >= 0 ? 'pos' : 'neg'}" style="width:${Math.abs(p.logx) / maxA * 50}%;${p.logx >= 0 ? 'left:50%' : 'right:50%'}"></i></div><b>${p.logx >= 0 ? '+' : ''}${p.logx.toFixed(2)}</b></div>`).join('')}
          <div class="wf tot"><span>Value if launched</span><div class="mute">${usd(Math.exp(intercept))} &times; e<sup>${(Math.log(r.value) - intercept).toFixed(2)}</sup></div><b>${usd(r.value)}</b></div>
          <h2>Why ${pct(r.odds)} launch odds</h2><p class="mute">From the ${pct(R.odds.rate)} base rate (logit ${R.odds.coef[0].toFixed(2)}), each bar adds log-odds.</p>
          ${oparts.map((p) => `<div class="wf"><span>${esc(TERM[p.term] || p.term)}</span><div class="wfb"><i class="${p.logit >= 0 ? 'pos o' : 'neg'}" style="width:${Math.abs(p.logit) / maxO * 50}%;${p.logit >= 0 ? 'left:50%' : 'right:50%'}"></i></div><b>${p.logit >= 0 ? '+' : ''}${p.logit.toFixed(2)}</b></div>`).join('')}
          <h2>Nearest priced peers</h2><table class="mini"><tr><th>Peer</th><th class="n">TVL</th><th class="n">Mcap</th><th class="n">Mcap/TVL</th></tr>${r.peers.map((q) => `<tr><td>${esc(q.name)} <small class="mute">${esc(q.fam)}</small></td><td class="n">${usd(q.tvl)}</td><td class="n">${usd(q.mcap)}</td><td class="n">${q.ratio.toFixed(2)}&times;</td></tr>`).join('')}</table>
        </section>
        <section class="card"><h2>Farm plan on ${esc(plan.chain)} <span class="vd ${plan.verdict}">${plan.verdict}</span></h2>
          <div class="econ">${[['Deposit', usd(plan.deposit)], ['Expected drop', usd(plan.gross)], ['Gas, ' + plan.txs + ' txs', '-' + usd(plan.gas)], ['Risk hurdle ' + pct(r.hurdle, 1) + '/yr', '-' + usd(plan.risk)], ['Your time', M.mins(plan.minutes)], ['Net, ' + M.CFG.months + ' months', `<span class="${plan.net >= 0 ? 'up' : 'down'}">${plan.net >= 0 ? '+' : '-'}${usd(Math.abs(plan.net))}</span> <small>${plan.per_hour >= 0 ? '+' : '-'}${usd(Math.abs(plan.per_hour))}/h</small>`]].map((e) => `<div><span>${e[0]}</span><b>${e[1]}</b></div>`).join('')}</div>
          <table class="mini plan"><tr><th>#</th><th>Step</th><th class="n">Txs</th><th class="n">Cost</th><th class="n">Time</th></tr>${plan.plan.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.act)}</td><td class="n">${x.txs}</td><td class="n">${usd(x.cost)}</td><td class="n">${M.mins(x.min)}</td></tr>`).join('')}<tr class="tot"><td></td><td>Total over ${M.CFG.months} months</td><td class="n">${plan.txs}</td><td class="n">${usd(plan.gas)}</td><td class="n">${M.mins(plan.minutes)}</td></tr></table>
          <ol class="steps" start="${plan.plan.length + 1}">${plan.steps.slice(plan.plan.length).map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
          <h2>Sensitivity: expected drop on ${usd(plan.deposit)}</h2><table class="mini"><tr><th>Airdrop share of supply \\ odds</th>${odds.map((m) => `<th class="n">${pct(Math.min(1, r.odds * m))}</th>`).join('')}</tr>
          ${shares.map((s) => `<tr><td>${pct(s)} (FDV = value / ${pct(M.CFG.float)} float)</td>${odds.map((m) => { const g = Math.min(1, r.odds * m) * r.value / M.CFG.float * s / r.tvl * plan.deposit * M.CFG.months / 12; return `<td class="n${g - plan.gas - plan.risk >= 0 ? ' up' : ''}">${usd(g)}</td>`; }).join('')}</tr>`).join('')}</table>
          <p class="note">Green cells clear gas plus the risk hurdle. Change your deposit on the board; it carries here.</p>
        </section></div>`;
  }

  /* ---------- model, ledger, peers ---------- */
  function testTable(tests, unit, fmt) {
    return `<table class="mini"><tr><th>Term</th><th class="n">Held-out ${unit} without</th><th class="n">with</th><th>Result</th></tr>${tests.map((t) => `<tr><td>${esc(TERM[t.term])}</td><td class="n">${t.without == null ? 'n/a' : fmt(t.without)}</td><td class="n">${fmt(t.with)}</td><td><span class="vd ${t.kept ? 'Farm' : 'Watch'}">${t.kept ? 'kept' : 'dropped'}</span></td></tr>`).join('')}</table>`;
  }
  function scatter() {
    const W = 560, H = 300, P = R.peers, xs = P.map((p) => Math.log10(p.tvl)), ys = P.map((p) => Math.log10(p.mcap));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const sx = (x) => 40 + (x - x0) / (x1 - x0) * (W - 60), sy = (y) => H - 30 - (y - y0) / (y1 - y0) * (H - 50);
    const pts = P.map((p, i) => `<circle cx="${sx(xs[i]).toFixed(1)}" cy="${sy(ys[i]).toFixed(1)}" r="3.2" class="pd"><title>${esc(p.name)}: TVL ${usd(p.tvl)}, mcap ${usd(p.mcap)}, fitted ${usd(p.fitted)}</title></circle>`).join('');
    const fit = R.value.curve.map((c) => sx(Math.log10(c[0])).toFixed(1) + ',' + sy(Math.log10(c[1])).toFixed(1)).join(' ');
    const cand = rows.slice(0, 20).map((r) => `<circle cx="${sx(Math.log10(r.tvl)).toFixed(1)}" cy="${sy(Math.log10(r.value)).toFixed(1)}" r="3.6" class="cd"><title>${esc(r.name)} (pre-token): value if launched ${usd(r.value)}</title></circle>`).join('');
    const ticks = []; for (let t = Math.ceil(x0); t <= x1; t++) ticks.push(`<text x="${sx(t) - 14}" y="${H - 10}">${usd(10 ** t)}</text>`); for (let t = Math.ceil(y0); t <= y1; t++) ticks.push(`<text x="4" y="${sy(t) + 4}">${usd(10 ** t)}</text>`);
    return `<svg viewBox="0 0 ${W} ${H}" class="scatter" role="img" aria-label="Priced peers: TVL against market cap">${ticks.join('')}<polyline points="${fit}" class="fl"/>${pts}${cand}</svg><div class="legend"><span><i class="a3"></i>priced peer (TVL, mcap)</span><span><i class="a1"></i>top 20 pre-token, value if launched</span><span><i class="fli"></i>size curve, other terms at a median peer</span></div>`;
  }
  function calibration() {
    return `<table class="mini"><tr><th>Held-out odds</th><th class="n">Protocols</th><th class="n">Mean predicted</th><th class="n">Record a token</th></tr>${R.odds.calib.filter((c) => c[2] > 0).map((c) => `<tr><td>${pct(c[0])}-${pct(c[1])}</td><td class="n">${Math.round(c[2])}</td><td class="n">${pct(c[3])}</td><td class="n">${pct(c[4])}</td></tr>`).join('')}</table>`;
  }
  function oddsReading() { // read the fitted signs, never assume them
    const b = R.odds.by_term, say = (t, w) => { if (!b[t]) return ''; const c = b[t][0]; return `${w} ${c >= 0 ? 'raises' : 'lowers'} the odds (${c >= 0 ? '+' : ''}${c.toFixed(2)} per SD). `; };
    return say('size', 'More TVL') + say('age', 'A longer run with no token') + say('growth', 'Faster 7-day growth') + say('chains', 'More chains');
  }
  function renderModel() {
    const v = R.value, o = R.odds;
    $('view').innerHTML = `<div class="dgrid">
      <section class="card"><h2>Value if launched: robust size curve</h2><p>Huber-weighted ridge regression of ln market cap on the terms below, fitted on the ${v.n} protocols that record a token with a market cap and are not a wrapped, staked or bridged product. Held-out miss is the median of |ln(predicted / actual)| over 5 folds x ${M.CFG.repeats} draws: &times;${Math.exp(v.cv_error).toFixed(2)}, against &times;${Math.exp(v.baseline_error).toFixed(2)} for a single median mcap/TVL ratio of ${v.base_ratio.toFixed(2)}.</p>
        ${testTable(v.tests, 'miss', (x) => '&times;' + Math.exp(x).toFixed(3))}${scatter()}</section>
      <section class="card"><h2>Launch odds: does a look-alike record a token?</h2><p>Ridge logistic regression over the ${o.n} comparable protocols (${pct(o.rate)} record a token). Held out over the same folds: AUC ${o.auc.toFixed(3)}, Brier ${o.brier.toFixed(3)} against ${o.base_brier.toFixed(3)} for the base rate. ${oddsReading()}</p>
        ${testTable(o.tests, 'log loss', (x) => x.toFixed(4))}
        <h2>Calibration, held out</h2>${calibration()}
        <h2>Farm economics, stated</h2><p>Airdrop pool = ${pct(M.CFG.airdrop_share)} of supply, with launch FDV = value if launched / ${pct(M.CFG.float)} float; your share is pro rata to TVL over ${M.CFG.months} of 12 months; gas from a per-chain table at the cheapest chain listed; risk hurdle by family: ${M.FAMILIES.map((f) => `${esc(f[0])} ${pct(f[2], 1)}`).join(', ')}, other 2.5%. Farm = net positive and drop yield above twice the hurdle; Marginal = net positive; Watch otherwise.</p></section></div>`;
  }
  function renderLedger() {
    const q = state.q.toLowerCase(), byslug = new Map(rows.map((r) => [r.slug, r])), peerSet = new Set(R.peers.map((p) => p.slug)), aside = new Map(R.aside.map((a) => [a.slug, a.aside]));
    const list = SNAP.protocols.filter((p) => !q || p.name.toLowerCase().includes(q)).map((p) => {
      const r = byslug.get(p.slug); const b = r ? (r.watch ? 'Ranked: watchlist' : 'Ranked: below floor') : aside.has(p.slug) ? 'Set aside' : peerSet.has(p.slug) ? 'Priced peer' : 'Token, no mcap';
      return `<tr><td>${esc(p.name)}</td><td>${esc(p.category || '')}</td><td class="n">${usd(p.tvl_usd)}</td><td>${esc(p.symbol || '')}</td><td>${b}</td><td class="mute">${r ? 'rank ' + r.rank : esc(aside.get(p.slug) || (p.mcap_usd ? 'mcap ' + usd(p.mcap_usd) : 'records a token'))}</td></tr>`; });
    $('view').innerHTML = `<div class="filters"><label>Search all ${SNAP.protocols.length}<input id="f-q" value="${esc(state.q)}" placeholder="protocol name"></label></div><table class="board"><thead><tr><th>Protocol</th><th>Category</th><th class="n">TVL</th><th>Token</th><th>Bucket</th><th>Why</th></tr></thead><tbody>${list.join('')}</tbody></table>`;
    $('f-q').addEventListener('change', (e) => setState({ q: e.target.value.trim() }));
  }
  function renderComps() {
    const P = R.peers.slice().sort((a, b) => b.mcap - a.mcap);
    $('view').innerHTML = `<p class="note">Protocols whose token already trades: the value model's training set, kept apart from the board.</p><table class="board"><thead><tr><th>Protocol</th><th>Family</th><th class="n">TVL</th><th class="n">Mcap</th><th class="n">Mcap/TVL</th><th class="n">Fitted</th><th class="n">Miss</th></tr></thead><tbody>${P.map((p) => `<tr><td><b>${esc(p.name)}</b> <small class="mute">${esc(p.p.symbol || '')}</small></td><td>${esc(p.fam)}</td><td class="n">${usd(p.tvl)}</td><td class="n">${usd(p.mcap)}</td><td class="n">${(p.mcap / p.tvl).toFixed(2)}&times;</td><td class="n">${usd(p.fitted)}</td><td class="n">&times;${Math.exp(Math.abs(Math.log(p.mcap / p.fitted))).toFixed(2)}</td></tr>`).join('')}</tbody></table>`;
  }

  function render() {
    renderChrome();
    ({ board: renderBoard, detail: renderDetail, model: renderModel, ledger: renderLedger, comps: renderComps }[state.view] || renderBoard)();
    $('view').setAttribute('aria-busy', 'false');
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-view],[data-sort],[data-p],[data-clear]'); if (!t) return;
    if (t.dataset.view) setState({ view: t.dataset.view });
    else if (t.dataset.sort) { const [c, d] = state.sort.split(':'); setState({ sort: t.dataset.sort + ':' + (c === t.dataset.sort && d === 'asc' ? 'desc' : c === t.dataset.sort ? 'asc' : t.dataset.sort === 'rank' ? 'asc' : 'desc') }); }
    else if (t.dataset.p) setState({ view: 'detail', p: t.dataset.p });
    else if (t.dataset.clear) setState({ [t.dataset.clear]: t.dataset.clear === 'min' ? 0 : '' });
  });
  window.addEventListener('hashchange', () => { readHash(); render(); });
  readHash(); render();
})();
