/* Launchpoint radar model. One file, run twice: main.ts writes board.json with it, and the page
   refits it in the browser from the raw snapshot in data.js, so every number on screen comes
   from this code. No names are special-cased; every protocol goes through the same functions.

   implied value = value if launched (size curve fitted on token peers with a market cap)
                 x launch odds     (logit fitted on every comparable protocol: records a token?)
   Each candidate term is kept only if it lowers the 5-fold held-out error, 3 repeats. */
(function (root) {
  'use strict';
  const CFG = {
    seed: 20261114, folds: 5, repeats: 3, boot: 120, ridge: 0.6,
    airdrop_share: 0.10, float: 0.25, months: 6, deposit: 10000, carry: 0.043,
  };
  const EXCL_CAT = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  const EXCH = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
  const VERSION = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  const WRAP = /\b(wrapped|staked|staking)\b/i;
  // category -> family; risk premium is the yearly hurdle a farm must beat on top of gas.
  const FAMILIES = [
    ['Vaults & curators', /curator|allocator|yield|farm|liquidity manager|basis|insurance|governance/i, 0.015],
    ['Lending & CDP', /lend|cdp|collateral|credit|stablecoin|uncollateral/i, 0.012],
    ['RWA', /rwa|treasur|real/i, 0.008],
    ['DEX & perps', /dex|deriv|perp|option|launchpad|prediction|nft market/i, 0.03],
    ['Restaking & staking', /restak|staking|validator|anchor btc|decentralized btc/i, 0.02],
    ['Infra & chains', /chain|bridge|payment|cross|service|oracle|wallet|privacy|cex|cedefi|sdk|interface/i, 0.02],
  ];
  const OTHER = ['Other', null, 0.025];
  const GAS = { Ethereum: 6, Bitcoin: 3, Solana: 0.01, Arbitrum: 0.08, Base: 0.05, 'OP Mainnet': 0.06, Optimism: 0.06,
    BSC: 0.15, Polygon: 0.03, Avalanche: 0.1, Sui: 0.02, Aptos: 0.01, Hyperliquid: 0.05, 'Hyperliquid L1': 0.05,
    Tron: 1.2, Sonic: 0.02, Berachain: 0.05, Linea: 0.08, Scroll: 0.08, Mantle: 0.05, TON: 0.05, Near: 0.01 };

  /* ---------- tiny numerics ---------- */
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function median(xs) { const s = xs.slice().sort((a, b) => a - b), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; }
  function quantile(xs, q) { const s = xs.slice().sort((a, b) => a - b); const i = (s.length - 1) * q, lo = Math.floor(i); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo); }
  function solve(A, b) { // Gaussian elimination with partial pivoting
    const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]]; const d = M[c][c] || 1e-12;
      for (let r = c + 1; r < n; r++) { const f = M[r][c] / d; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / (M[r][r] || 1e-12); }
    return x;
  }
  function weightedRidge(X, y, w, lam) { // (X'WX + lam I*) b = X'Wy, intercept unpenalised
    const k = X[0].length, A = Array.from({ length: k }, () => new Array(k).fill(0)), b = new Array(k).fill(0);
    for (let i = 0; i < X.length; i++) { const xi = X[i], wi = w[i]; for (let a = 0; a < k; a++) { b[a] += wi * xi[a] * y[i]; for (let c = a; c < k; c++) A[a][c] += wi * xi[a] * xi[c]; } }
    for (let a = 0; a < k; a++) { for (let c = 0; c < a; c++) A[a][c] = A[c][a]; if (a) A[a][a] += lam; }
    return solve(A, b);
  }
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

  /** Huber IRLS on log market cap: robust to the few peers priced far from their size. */
  function fitHuber(X, y) {
    let w = y.map(() => 1), b = weightedRidge(X, y, w, CFG.ridge);
    for (let it = 0; it < 25; it++) {
      const r = X.map((x, i) => y[i] - dot(x, b)), s = 1.4826 * median(r.map(Math.abs)) || 1, k = 1.345 * s;
      w = r.map((e) => (Math.abs(e) <= k ? 1 : k / Math.abs(e)));
      b = weightedRidge(X, y, w, CFG.ridge);
    }
    return b;
  }
  /** Ridge logistic regression by Newton steps. */
  function fitLogit(X, y) {
    let b = new Array(X[0].length).fill(0);
    for (let it = 0; it < 12; it++) {
      const p = X.map((x) => sigmoid(dot(x, b))), w = p.map((q) => Math.max(q * (1 - q), 1e-6));
      const z = X.map((x, i) => dot(x, b) + (y[i] - p[i]) / w[i]);
      b = weightedRidge(X, z, w, CFG.ridge);
    }
    return b;
  }
  function auc(p, y) {
    const idx = p.map((v, i) => i).sort((a, b) => p[a] - p[b] || a - b); let rank = 0, pos = 0, sum = 0;
    for (let i = 0; i < idx.length;) { let j = i; while (j < idx.length && p[idx[j]] === p[idx[i]]) j++; const r = (i + j + 1) / 2; for (let k = i; k < j; k++) if (y[idx[k]]) { sum += r; pos++; } i = j; rank = j; }
    const neg = rank - pos; return pos && neg ? (sum - pos * (pos + 1) / 2) / (pos * neg) : 0.5;
  }

  /* ---------- the snapshot, read once ---------- */
  function familyOf(cat) { for (const f of FAMILIES) if (cat && f[1].test(cat)) return f; return OTHER; }
  function setAsideReason(p) {
    if (EXCL_CAT.includes(p.category)) return 'Product category (' + p.category + ')';
    if (VERSION.test(p.name)) return 'Versioned name';
    if (WRAP.test(p.name)) return 'Wrapped / staked product';
    if (EXCH.test(p.name)) return 'Exchange product';
    return null;
  }
  function prepare(snap) {
    const asOf = Date.parse(snap.as_of + 'T00:00:00Z'), watch = new Set(snap.watchlist);
    const ages = snap.protocols.filter((p) => p.listed_at).map((p) => (asOf - Date.parse(p.listed_at + 'T00:00:00Z')) / 864e5);
    const ageMed = median(ages), cc = {}, ch = {};
    snap.protocols.forEach((p) => { if (!setAsideReason(p)) { cc[p.category] = (cc[p.category] || 0) + 1; p.chains.forEach((c) => { ch[c] = (ch[c] || 0) + 1; }); } });
    CATS = Object.keys(cc).filter((c) => c !== 'null' && cc[c] >= 12).sort(); CHAINS = Object.keys(ch).filter((c) => ch[c] >= 25).sort();
    return snap.protocols.map((p) => {
      const fam = familyOf(p.category), known = !!p.listed_at;
      const age = known ? Math.max(0, (asOf - Date.parse(p.listed_at + 'T00:00:00Z')) / 864e5) : ageMed;
      return {
        p, slug: p.slug, name: p.name, fam: fam[0], hurdle: fam[2], tvl: p.tvl_usd, g7: p.change_7d,
        age: Math.round(age), ageKnown: known, chains: p.chains, token: !!(p.gecko_id || p.symbol),
        mcap: p.mcap_usd, aside: setAsideReason(p), watch: watch.has(p.slug),
        f: { size: Math.log(p.tvl_usd), age: Math.log1p(age / 365), unknownAge: known ? 0 : 1,
          growth: Math.max(-30, Math.min(30, p.change_7d ?? 0)) / 100, chains: Math.log(Math.max(1, p.chains.length)) },
      };
    });
  }
  const TERMS = {
    size: (r) => [r.f.size], age: (r) => [r.f.age, r.f.unknownAge], growth: (r) => [r.f.growth],
    chains: (r) => [r.f.chains], tracked: (r) => [r.age / 365], curve: (r) => [r.f.size * r.f.size / 20, r.f.age * r.f.age, r.f.size * r.f.age / 5], family: (r) => FAMILIES.map((f) => (r.fam === f[0] ? 1 : 0)),
    category: (r) => CATS.map((c) => (r.p.category === c ? 1 : 0)), chain: (r) => CHAINS.map((c) => (r.chains.includes(c) ? 1 : 0)),
  };
  let CATS = [], CHAINS = [];
  function design(rows, terms) {
    const raw = rows.map((r) => terms.flatMap((t) => TERMS[t](r)));
    const k = raw[0].length, mu = [], sd = [];
    for (let j = 0; j < k; j++) { const c = raw.map((x) => x[j]); const m = c.reduce((a, b) => a + b, 0) / c.length; mu.push(m); sd.push(Math.sqrt(c.reduce((a, b) => a + (b - m) ** 2, 0) / c.length) || 1); }
    const enc = (r) => [1].concat(terms.flatMap((t) => TERMS[t](r)).map((v, j) => (v - mu[j]) / sd[j]));
    return { X: rows.map(enc), enc };
  }
  function foldsOf(n, seed) { const r = rng(seed), idx = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; } const f = new Array(n); idx.forEach((v, i) => { f[v] = i % CFG.folds; }); return f; }
  /** Held-out predictions for every row, repeated over several fold draws. */
  function crossPredict(rows, terms, kind) {
    const out = [];
    for (let rep = 0; rep < CFG.repeats; rep++) {
      const folds = foldsOf(rows.length, CFG.seed + rep), pred = new Array(rows.length);
      for (let k = 0; k < CFG.folds; k++) {
        const tr = rows.filter((_, i) => folds[i] !== k), d = design(tr, terms);
        const b = kind === 'value' ? fitHuber(d.X, tr.map((r) => Math.log(r.mcap))) : fitLogit(d.X, tr.map((r) => +r.token));
        rows.forEach((r, i) => { if (folds[i] === k) pred[i] = dot(d.enc(r), b); });
      }
      out.push(pred);
    }
    return out;
  }
  function valueError(rows, terms) { // median |ln(pred/actual)| over held-out rows
    const errs = []; crossPredict(rows, terms, 'value').forEach((pr) => rows.forEach((r, i) => errs.push(Math.abs(pr[i] - Math.log(r.mcap))))); return median(errs);
  }
  function oddsScore(rows, terms) {
    const y = rows.map((r) => +r.token); let ll = 0, br = 0, au = 0; const preds = crossPredict(rows, terms, 'odds');
    preds.forEach((pr) => { const p = pr.map(sigmoid); p.forEach((q, i) => { const c = Math.min(1 - 1e-6, Math.max(1e-6, q)); ll -= y[i] ? Math.log(c) : Math.log(1 - c); br += (q - y[i]) ** 2; }); au += auc(p, y); });
    const n = rows.length * preds.length, calib = [0, 0.2, 0.4, 0.6, 0.8, 1].slice(0, 5).map((lo) => { const hi = lo + 0.2; let k = 0, sp = 0, sy = 0; preds.forEach((pr) => pr.forEach((z, i) => { const q = sigmoid(z); if (q >= lo && (q < hi || hi >= 1)) { k++; sp += q; sy += y[i]; } })); return [lo, hi, k / preds.length, k ? sp / k : 0, k ? sy / k : 0]; });
    return { logloss: ll / n, brier: br / n, auc: au / preds.length, calib };
  }
  /** Greedy forward selection: a term stays only when it beats the held-out error without it. */
  function selectTerms(rows, kind) {
    const score = kind === 'value' ? (t) => valueError(rows, t) : (t) => oddsScore(rows, t).logloss;
    let kept = ['size'], best = score(kept); const log = [{ term: 'size', without: null, with: best, kept: true }], pool = ['age', 'tracked', 'growth', 'chains', 'curve', 'family', 'category', 'chain'];
    while (pool.length) {
      const tries = pool.map((t) => ({ t, s: score(kept.concat([t])) })).sort((a, b) => a.s - b.s);
      for (const tr of tries) if (tr !== tries[0] || tr.s >= best * 0.995) log.push({ term: tr.t, without: best, with: tr.s, kept: false });
      if (tries[0].s < best * 0.995) { log.push({ term: tries[0].t, without: best, with: tries[0].s, kept: true }); kept = kept.concat([tries[0].t]); best = tries[0].s; pool.splice(pool.indexOf(tries[0].t), 1); } else break;
    }
    // one row per candidate: the last test it faced
    const last = {}; log.forEach((l) => { last[l.term] = l; }); return { terms: kept, error: best, tests: Object.values(last) };
  }

  /* ---------- farm economics ---------- */
  function farmChain(chains) { let best = null; for (const c of chains) { const g = GAS[c] ?? 0.25; if (!best || g < best.gas) best = { chain: c, gas: g }; } return best || { chain: 'its chain', gas: 0.25 }; }
  const usd = (v) => (v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'k' : '$' + v.toFixed(v < 10 ? 2 : 0));
  const mins = (m) => (m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min');
  /** A costed plan: every step carries its transactions, dollars and minutes; totals and net come from them. */
  function farmPlan(r, deposit) {
    const fc = farmChain(r.chains), D = deposit || CFG.deposit, M = CFG.months, g = fc.gas, weeks = Math.round(M * 52 / 12);
    // airdrop = share of total supply; launch FDV = launch mcap / float
    const pool = r.value / CFG.float * CFG.airdrop_share, dropApr = r.odds * pool / r.tvl;
    const gross = D * dropApr * M / 12, risk = D * r.hurdle * M / 12;
    const verb = {
      'Vaults & curators': [`Deposit the USDC into the largest vault ${r.name} runs or curates on ${fc.chain}: the deepest vault holds most of its ${usd(r.tvl)} TVL and is the one a points program counts first`, 2, 10],
      'Lending & CDP': [`Supply the USDC to ${r.name} on ${fc.chain}; borrow nothing, or under 30% LTV only if borrowers earn points, so liquidation risk stays near zero`, 2, 10],
      RWA: [`Pass ${r.name}'s onboarding (KYC if asked, one-off) and subscribe to its main tokenised product on ${fc.chain}; its own yield covers the carry, the drop is upside`, 2, 30],
      'DEX & perps': [`Provide liquidity to ${r.name}'s deepest stable pair on ${fc.chain}, or trade small with low leverage; budget impermanent loss at ~${(r.hurdle * 100).toFixed(1)}%/yr`, 2, 15],
      'Restaking & staking': [`Stake or restake through ${r.name} on ${fc.chain}; read the unbonding period first, exits can take days`, 2, 15],
      'Infra & chains': [`Use ${r.name} on ${fc.chain} as its users do: bridge in, keep a balance and make real transactions`, 2, 20],
      Other: [`Open a position in ${r.name}'s main product on ${fc.chain}, sized so a full loss stays inside your risk budget`, 2, 15],
    }[r.fam];
    const plan = [
      [`Fund a fresh wallet on ${fc.chain}, the cheapest of its ${r.chains.length} chain${r.chains.length > 1 ? 's' : ''} at ~${usd(g)} a transaction, with ${usd(D)} USDC plus gas (bridge or exchange withdrawal)`, 1, 15],
      verb,
      [`Top up once a month so the position keeps a steady points balance${r.fam === 'DEX & perps' || r.fam === 'Infra & chains' ? ' and a weekly activity streak' : ''}`, M, 5 * M],
      [`Check weekly for a points page, season or token form; last week its TVL moved ${r.g7 == null ? 'n/a' : (r.g7 > 0 ? '+' : '') + r.g7.toFixed(1) + '%'}, and a falling TVL raises the pro-rata share of those who stay`, 0, 5 * weeks],
      [`Exit (withdraw and bridge out) if TVL falls 30% in a week, the token ships with no user allocation, or ${M} months pass with no points program`, 2, 15],
    ].map(([act, txs, min]) => ({ act, txs, cost: txs * g, min }));
    const txs = plan.reduce((a, x) => a + x.txs, 0), gas = plan.reduce((a, x) => a + x.cost, 0), minutes = plan.reduce((a, x) => a + x.min, 0);
    const net = gross - gas - risk, perHour = net / (minutes / 60), edge = dropApr - r.hurdle, breakEven = edge > 0 ? gas / (edge * M / 12) : null;
    const verdict = net > 0 && dropApr > 2 * r.hurdle ? 'Farm' : net > 0 ? 'Marginal' : 'Watch';
    const steps = plan.map((x) => `${x.act}. Cost: ${x.txs ? x.txs + ' tx, ~' + usd(x.cost) : '$0'}; time: ${mins(x.min)}.`).concat([
      `Payoff on ${usd(D)} over ${M} months: expected drop ${usd(gross)} (${(r.odds * 100).toFixed(0)}% odds x ${(CFG.airdrop_share * 100).toFixed(0)}% of a ${usd(r.value / CFG.float)} launch FDV, pro rata to ${usd(r.tvl)} TVL) minus ${usd(gas)} gas and ${usd(risk)} risk hurdle = net ${net >= 0 ? '+' : '-'}${usd(Math.abs(net))}, ${perHour >= 0 ? '+' : '-'}${usd(Math.abs(perHour))} per hour of your time: ${verdict}.`,
      breakEven ? `Size: break-even from ${usd(breakEven)} deposited; keep it under 5% of your portfolio, contract risk does not shrink with size.` : `Size: the drop yield (${(dropApr * 100).toFixed(2)}%/yr) does not clear its ${(r.hurdle * 100).toFixed(1)}%/yr risk hurdle; farm it only with capital already parked on ${fc.chain}, under 2% of your portfolio.`,
    ]);
    return { chain: fc.chain, gas_per_tx: g, plan, txs, gas, gross, risk, net, per_hour: perHour, drop_apr: dropApr, break_even: breakEven, verdict, minutes, deposit: D, steps };
  }

  /* ---------- the whole radar ---------- */
  function buildRadar(snap, opts) {
    const o = opts || {}, all = prepare(snap);
    const comparable = all.filter((r) => !r.aside), peers = comparable.filter((r) => r.token && r.mcap > 0);
    const vSel = selectTerms(peers, 'value'), oSel = selectTerms(comparable, 'odds');
    const vD = design(peers, vSel.terms), vB = fitHuber(vD.X, peers.map((r) => Math.log(r.mcap)));
    const oD = design(comparable, oSel.terms), oB = fitLogit(oD.X, comparable.map((r) => +r.token));
    const byTerm = (terms, b) => { const m = {}; let at = 1; terms.forEach((t) => { const n = TERMS[t](peers[0]).length; m[t] = b.slice(at, at + n); at += n; }); return m; };
    const base = median(peers.map((r) => Math.log(r.mcap / r.tvl)));
    const baseErr = median(peers.map((r) => Math.abs(Math.log(r.tvl) + base - Math.log(r.mcap))));
    const oddsFit = oddsScore(comparable, oSel.terms), rate = comparable.filter((r) => r.token).length / comparable.length;
    const cand = comparable.filter((r) => !r.token);
    cand.forEach((r) => {
      const xv = vD.enc(r), xo = oD.enc(r);
      r.value = Math.exp(dot(xv, vB)); r.odds = sigmoid(dot(xo, oB));
      let at = 1; r.vparts = vSel.terms.map((t) => { const n = TERMS[t](r).length; let s = 0; for (let j = 0; j < n; j++) s += xv[at + j] * vB[at + j]; at += n; return { term: t, logx: s }; });
      at = 1; r.oparts = oSel.terms.map((t) => { const n = TERMS[t](r).length; let s = 0; for (let j = 0; j < n; j++) s += xo[at + j] * oB[at + j]; at += n; return { term: t, logit: s }; });
      r.implied = Math.max(1, Math.round(r.value * r.odds));
    });
    // bootstrap: refit both models on resampled rows, terms fixed
    const R = rng(CFG.seed ^ 0x5bd1), boots = cand.map(() => []), B = o.boot ?? CFG.boot;
    for (let b = 0; b < B; b++) {
      const pv = peers.map(() => peers[Math.floor(R() * peers.length)]), pc = comparable.map(() => comparable[Math.floor(R() * comparable.length)]);
      const dv = design(pv, vSel.terms), bv = fitHuber(dv.X, pv.map((r) => Math.log(r.mcap)));
      const dO = design(pc, oSel.terms), bo = fitLogit(dO.X, pc.map((r) => +r.token));
      const iv = cand.map((r) => Math.exp(dot(dv.enc(r), bv)) * sigmoid(dot(dO.enc(r), bo)));
      const order = iv.map((v, i) => i).sort((a, c) => iv[c] - iv[a] || (cand[a].slug < cand[c].slug ? -1 : 1));
      order.forEach((i, k) => boots[i].push([iv[i], k + 1]));
    }
    cand.forEach((r, i) => { const v = boots[i].map((x) => x[0]), k = boots[i].map((x) => x[1]); r.lo = v.length ? quantile(v, 0.1) : r.implied; r.hi = v.length ? quantile(v, 0.9) : r.implied; r.rankLo = k.length ? Math.round(quantile(k, 0.1)) : 0; r.rankHi = k.length ? Math.round(quantile(k, 0.9)) : 0; });
    cand.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1));
    cand.forEach((r, i) => { r.rank = i + 1; r.plan = farmPlan(r, o.deposit); });
    // nearest priced peers: same family first, then closest size
    cand.forEach((r) => { r.peers = peers.slice().sort((a, b) => ((a.fam !== r.fam) - (b.fam !== r.fam)) || Math.abs(a.f.size - r.f.size) - Math.abs(b.f.size - r.f.size) || (a.slug < b.slug ? -1 : 1)).slice(0, 5).map((q) => ({ name: q.name, tvl: q.tvl, mcap: q.mcap, ratio: q.mcap / q.tvl, fam: q.fam })); });
    peers.forEach((r) => { r.fitted = Math.exp(dot(vD.enc(r), vB)); });
    // the size curve alone: a median peer whose TVL is swept across the range
    const mid = peers.slice().sort((a, b) => a.f.size - b.f.size)[peers.length >> 1], lo = Math.min(...peers.map((r) => r.f.size)), hi = Math.max(...peers.map((r) => r.f.size));
    const curve = []; for (let i = 0; i <= 24; i++) { const sz = lo + (hi - lo) * i / 24, q = Object.assign({}, mid, { f: Object.assign({}, mid.f, { size: sz }) }); curve.push([Math.exp(sz), Math.exp(dot(vD.enc(q), vB))]); }
    const accounting = [
      ['Ranked: watchlist', cand.filter((r) => r.watch).length],
      ['Ranked: below the $50M floor', cand.filter((r) => !r.watch).length],
      ['Token trades, priced (value peers)', peers.length],
      ['Token trades, no market cap', comparable.filter((r) => r.token && !(r.mcap > 0)).length],
      ['Set aside: product of a traded token', all.filter((r) => r.aside).length],
    ];
    return {
      as_of: snap.as_of, source: snap.source, floor: snap.floor_usd, total: all.length, watch_n: snap.watchlist.length, cfg: CFG,
      value: { terms: vSel.terms, tests: vSel.tests, coef: vB, by_term: byTerm(vSel.terms, vB), curve, cv_error: vSel.error, baseline_error: baseErr, n: peers.length, base_ratio: Math.exp(base) },
      odds: { terms: oSel.terms, tests: oSel.tests, coef: oB, by_term: byTerm(oSel.terms, oB), calib: oddsFit.calib, auc: oddsFit.auc, brier: oddsFit.brier, base_brier: rate * (1 - rate), n: comparable.length, rate },
      rows: cand, peers, aside: all.filter((r) => r.aside), accounting,
    };
  }
  function boardRows(radar) {
    return radar.rows.map((r) => ({ rank: r.rank, slug: r.slug, name: r.name, implied_value_usd: r.implied, value_if_launched_usd: Math.round(r.value), launch_odds: +r.odds.toFixed(4), implied_p10_usd: Math.round(r.lo), implied_p90_usd: Math.round(r.hi), rank_range: [r.rankLo, r.rankHi], watchlist: r.watch, category: r.p.category, family: r.fam, tvl_usd: r.tvl, change_7d: r.g7, days_tracked_no_token: r.age, verdict: r.plan.verdict, net_usd_on_10k: Math.round(r.plan.net), farm_steps: r.plan.steps }));
  }
  /** FNV-1a over the ranked slugs and values: the page shows it beside main.ts's own. */
  function digest(rows) { let h = 0x811c9dc5; for (const ch of rows.map((r) => r.rank + ':' + r.slug + ':' + r.implied_value_usd).join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h.toString(16).padStart(8, '0'); }
  const api = { mins, CFG, buildRadar, boardRows, farmPlan, digest, usd, FAMILIES, TERMS: Object.keys(TERMS) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RadarModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
