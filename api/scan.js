// api/scan.js  (Vercel serverless function, Node 18+)
const { getUniverse } = require('./universe');
const UA = { 'User-Agent': 'Mozilla/5.0' };

const hold = { intra: { at: 0, body: null }, swing: { at: 0, body: null } };
const TTL = { intra: 60 * 1000, swing: 10 * 60 * 1000 };

async function chart(sym, interval, range) {
  const u = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym + '.NS') + '?interval=' + interval + '&range=' + range;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(u, { headers: UA });
    if (r.status === 429) { await new Promise(ok => setTimeout(ok, 800 + Math.random() * 600)); continue; }
    if (!r.ok) return null;
    const j = await r.json();
    const c = j && j.chart && j.chart.result && j.chart.result[0];
    if (!c || !c.timestamp) return null;
    const q = c.indicators.quote[0];
    const out = [];
    for (let i = 0; i < c.timestamp.length; i++) {
      if ([q.open[i], q.high[i], q.low[i], q.close[i]].some(v => v == null)) continue;
      out.push({ t: c.timestamp[i], o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i] });
    }
    return out;
  }
  return null;
}

function istParts(ts) {
  const d = new Date(ts * 1000 + 5.5 * 3600 * 1000);
  return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

function sma(a, n) { if (a.length < n) return null; let s = 0; for (let i = a.length - n; i < a.length; i++) s += a[i]; return s / n; }

function rsi(closes, n = 14) {
  if (closes.length <= n) return null;
  let g = 0, l = 0;
  for (let i = closes.length - n; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) g += d; else l -= d;
  }
  if (l === 0) return 100;
  return 100 - 100 / (1 + g / l);
}

function round(n) { return Math.round(n * 100) / 100; }
function hhmm(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }

/* ---------- Intraday: 15 minute opening range breakout ---------- */
// The opening range is the candle that starts at 9:15 IST (it covers 9:15 to 9:30).
function orbForDay(day) {
  const first = day.find(b => istParts(b.t).min === 9 * 60 + 15);
  if (!first) return null;
  const hi = first.h, lo = first.l, mid = (hi + lo) / 2;
  for (const b of day) {
    const m = istParts(b.t).min;
    if (m < 9 * 60 + 30 || m > 14 * 60 + 45) continue;
    if (b.c > hi) return { side: 'BUY', entry: b.c, stop: mid, hi, lo, at: m, bar: b };
    if (b.c < lo) return { side: 'SELL', entry: b.c, stop: mid, hi, lo, at: m, bar: b };
  }
  return null;
}

function splitDays(bars) {
  const by = {};
  bars.forEach(b => { const d = istParts(b.t).day; (by[d] = by[d] || []).push(b); });
  return Object.keys(by).sort().map(k => ({ day: k, bars: by[k] }));
}

// Replay the rule on one past session: did the target (1R) or the stop come first?
function outcome(sig, bars) {
  const risk = Math.abs(sig.entry - sig.stop);
  const tgt = sig.side === 'BUY' ? sig.entry + risk : sig.entry - risk;
  for (const b of bars) {
    if (b.t <= sig.bar.t) continue;
    const hitStop = sig.side === 'BUY' ? b.l <= sig.stop : b.h >= sig.stop;
    const hitTgt = sig.side === 'BUY' ? b.h >= tgt : b.l <= tgt;
    if (hitStop) return 'stop'; // if both in one candle, assume the worse
    if (hitTgt) return 'target';
  }
  return 'open';
}

// Time Machine: 10,000 simulated rest-of-day paths, each candle drawn from this stock's own past candles at that time of day.
function timeMachine(sig, days, runs = 10000) {
  const risk = Math.abs(sig.entry - sig.stop);
  const tgt = sig.side === 'BUY' ? sig.entry + risk : sig.entry - risk;
  const slots = {};
  days.forEach(d => d.bars.forEach(b => {
    const m = istParts(b.t).min;
    (slots[m] = slots[m] || []).push({ up: b.h / b.o - 1, dn: b.l / b.o - 1, ch: b.c / b.o - 1 });
  }));
  const startMin = sig.at + 15;
  let tp = 0, sl = 0, op = 0;
  for (let r = 0; r < runs; r++) {
    let p = sig.entry, res = 'open';
    for (let m = startMin; m <= 15 * 60 + 15; m += 15) {
      const pool = slots[m];
      if (!pool || !pool.length) break;
      const s = pool[Math.floor(Math.random() * pool.length)];
      const hi = p * (1 + s.up), lo = p * (1 + s.dn);
      const hs = sig.side === 'BUY' ? lo <= sig.stop : hi >= sig.stop;
      const ht = sig.side === 'BUY' ? hi >= tgt : lo <= tgt;
      if (hs) { res = 'stop'; break; }
      if (ht) { res = 'target'; break; }
      p = p * (1 + s.ch);
    }
    if (res === 'target') tp++; else if (res === 'stop') sl++; else op++;
  }
  const pct = x => Math.round(x / runs * 1000) / 10;
  let fired = 0, w = 0, l = 0, o = 0;
  days.forEach(d => {
    const s = orbForDay(d.bars);
    if (!s) return;
    fired++;
    const out = outcome(s, d.bars);
    if (out === 'target') w++; else if (out === 'stop') l++; else o++;
  });
  const verdict = Math.abs(pct(tp) - pct(sl)) < 8
    ? 'Close to a coin flip.'
    : (pct(tp) > pct(sl) ? 'Leans to the target, but it is a simulation.' : 'Leans to the stop. Think twice.');
  return { tp: pct(tp), sl: pct(sl), open: pct(op), hist: fired + ' times: ' + w + ' hit the target, ' + l + ' the stop, ' + o + ' neither.', verdict };
}

async function intraday(sym) {
  const bars = await chart(sym, '15m', '60d');
  if (!bars || bars.length < 40) return null;
  const days = splitDays(bars);
  const today = days[days.length - 1];
  const past = days.slice(0, -1);
  const last = today.bars[today.bars.length - 1];
  const quote = { symbol: sym, price: last.c };
  const s = orbForDay(today.bars);
  if (!s) return { quote, signal: null };
  const risk = Math.abs(s.entry - s.stop);
  const target = s.side === 'BUY' ? s.entry + risk : s.entry - risk;
  const r = rsi(bars.map(b => b.c));
  const sig = {
    symbol: sym, side: s.side, state: 'triggered',
    entry: round(s.entry), stop: round(s.stop), target: round(target),
    reason: 'First 15 minute candle closed ' + (s.side === 'BUY' ? 'above the opening range high ' + round(s.hi) : 'below the opening range low ' + round(s.lo)) + ' at ' + hhmm(s.at) + ' IST. Stop at the range midpoint, target 1 times the risk. Exit by 3:15 PM. RSI ' + (r ? r.toFixed(0) : 'n/a') + '.',
    tm: past.length >= 10 ? timeMachine(s, past) : null
  };
  return { quote, signal: sig };
}

/* ---------- Swing: daily candles ---------- */
async function swing(sym) {
  const bars = await chart(sym, '1d', '1y');
  if (!bars || bars.length < 60) return null;
  const closes = bars.map(b => b.c);
  const last = bars[bars.length - 1];
  const quote = { symbol: sym, price: last.c };
  const s20 = sma(closes, 20), s50 = sma(closes, 50), r = rsi(closes);
  const prev20hi = Math.max(...bars.slice(-21, -1).map(b => b.h));
  const prev20lo = Math.min(...bars.slice(-21, -1).map(b => b.l));
  const atr = bars.slice(-14).reduce((a, b) => a + (b.h - b.l), 0) / 14;
  let sig = null;
  if (last.c > prev20hi && s20 > s50 && r < 75) {
    sig = { symbol: sym, side: 'BUY', state: 'triggered', entry: round(last.c), stop: round(last.c - 1.5 * atr), target: round(last.c + 3 * atr),
      reason: 'Closed above the 20 day high ' + round(prev20hi) + ', 20 day average above the 50 day average, RSI ' + r.toFixed(0) + ' (not overheated). Stop 1.5 ATR below, target 3 ATR above.' };
  } else if (last.c < prev20lo && s20 < s50 && r > 25) {
    sig = { symbol: sym, side: 'SELL', state: 'triggered', entry: round(last.c), stop: round(last.c + 1.5 * atr), target: round(last.c - 3 * atr),
      reason: 'Closed below the 20 day low ' + round(prev20lo) + ', 20 day average below the 50 day average, RSI ' + r.toFixed(0) + '. Stop 1.5 ATR above, target 3 ATR below. Short selling needs a broker that allows it.' };
  }
  return { quote, signal: sig };
}

async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      try { out[k] = await fn(items[k]); } catch (e) { out[k] = null; }
    }
  }));
  return out;
}

async function newsFor(sym) {
  try {
    const u = 'https://query1.finance.yahoo.com/v1/finance/search?q=' + encodeURIComponent(sym + '.NS') + '&newsCount=3&quotesCount=0';
    const r = await fetch(u, { headers: UA });
    if (!r.ok) return [];
    const j = await r.json();
    return (j.news || []).slice(0, 2).map(n => ({
      symbol: sym,
      title: n.title,
      time: new Date(n.providerPublishTime * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      tag: /result|earning|profit|q[1-4]/i.test(n.title) ? 'earnings' : ''
    }));
  } catch (e) { return []; }
}

module.exports = async (req, res) => {
  const mode = (req.query && req.query.mode) === 'swing' ? 'swing' : 'intra';
  const h = hold[mode];
  if (h.body && Date.now() - h.at < TTL[mode]) {
    res.setHeader('Cache-Control', 's-maxage=30');
    return res.status(200).json(h.body);
  }
  const uni = await getUniverse();
  const fn = mode === 'swing' ? swing : intraday;
  const rows = await pool(uni.list, 6, fn);
  const ok = rows.filter(Boolean);
  const signals = ok.map(r => r.signal).filter(Boolean).slice(0, 25);
  const quotes = ok.map(r => r.quote);
  const news = (await pool(signals.slice(0, 8).map(s => s.symbol), 4, newsFor)).flat().filter(Boolean);
  const body = {
    asof: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST',
    scanned: ok.length,
    signals, quotes, news,
    universe: { source: uni.source, count: uni.list.length, changes: uni.changes }
  };
  h.body = body; h.at = Date.now();
  res.setHeader('Cache-Control', 's-maxage=30');
  res.status(200).json(body);
};
