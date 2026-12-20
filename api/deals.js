// api/deals.js
const { getUniverse } = require('./universe');
const store = require('./store');
const UA = { 'User-Agent': 'Mozilla/5.0', 'Accept': 'text/csv,*/*' };
const FILES = [
  { kind: 'BULK',  urls: ['https://archives.nseindia.com/content/equities/bulk.csv',  'https://nsearchives.nseindia.com/content/equities/bulk.csv'] },
  { kind: 'BLOCK', urls: ['https://archives.nseindia.com/content/equities/block.csv', 'https://nsearchives.nseindia.com/content/equities/block.csv'] }
];

// Split one CSV line, respecting quoted commas.
function cells(line) {
  const out = [];
  let cur = '', q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === ',' && !q) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim());
}

function parse(csv, kind) {
  const lines = csv.split(/\r?\n/).filter(Boolean);
  lines.shift(); // header row
  const rows = [];
  for (const ln of lines) {
    const c = cells(ln);
    if (c.length < 7) continue;
    const qty = Number(c[5].replace(/,/g, ''));
    const price = Number(c[6].replace(/,/g, ''));
    if (!Number.isFinite(qty) || !Number.isFinite(price)) continue;
    const side = /^b/i.test(c[4]) ? 'BUY' : 'SELL';
    rows.push({ date: c[0], symbol: c[1], name: c[2], client: c[3], kind: side, qty, price, value: qty * price, type: kind });
  }
  return rows;
}

async function load(file) {
  for (const u of file.urls) {
    try {
      const r = await fetch(u, { headers: UA });
      if (!r.ok) continue;
      return parse(await r.text(), file.kind);
    } catch (e) { /* try next address */ }
  }
  return null; // could not load: say so, never invent
}

module.exports = async (req, res) => {
  // look back at saved days
  if (req.query && req.query.history) {
    const ks = (await store.keys('deals:*')).sort();
    const out = [];
    for (const k of ks) {
      const rows = await store.get(k);
      out.push({ day: k.slice(6), count: rows ? rows.length : 0 });
    }
    return res.status(200).json({ saved: out, enabled: store.enabled() });
  }
  if (req.query && req.query.day) {
    const rows = await store.get('deals:' + req.query.day);
    return res.status(200).json({ day: req.query.day, deals: rows || [] });
  }

  const [uni, bulk, block] = await Promise.all([getUniverse(), load(FILES[0]), load(FILES[1])]);
  const inIndex = new Set(uni.list);
  const all = [].concat(bulk || [], block || []);

  // churn: the same client bought and sold the same stock on the same day
  const key = r => r.symbol + '|' + r.client;
  const sides = {};
  all.forEach(r => { (sides[key(r)] = sides[key(r)] || new Set()).add(r.kind); });
  all.forEach(r => { r.churn = sides[key(r)].size === 2; r.nifty200 = inIndex.has(r.symbol); });

  // Nifty 200 first, then one-sided deals, then biggest value
  all.sort((a, b) => (b.nifty200 - a.nifty200) || ((a.churn ? 1 : 0) - (b.churn ? 1 : 0)) || (b.value - a.value));

  // keep today's file for 90 days
  if (all.length) {
    const k = 'deals:' + all[0].date;
    if (!(await store.get(k))) await store.set(k, all, 90 * 24 * 3600);
  }

  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600');
  res.status(200).json({
    asof: all.length ? all[0].date : null,
    status: { bulk: bulk ? 'ok' : 'failed', block: block ? 'ok' : 'failed' },
    count: all.length,
    deals: all.slice(0, 60)
  });
};
