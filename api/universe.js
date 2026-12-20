// api/universe.js
const store = require('./store');

const URLS = [
  'https://nsearchives.nseindia.com/content/indices/ind_nifty200list.csv',
  'https://www.niftyindices.com/IndexConstituent/ind_nifty200list.csv'
];
const UA = { 'User-Agent': 'Mozilla/5.0', 'Accept': 'text/csv,*/*' };

// Used only if NSE cannot be reached and nothing was saved yet.
const BACKUP = ['RELIANCE','TCS','HDFCBANK','ICICIBANK','INFY','BHARTIARTL','ITC','SBIN','LT','HINDUNILVR','KOTAKBANK','AXISBANK','BAJFINANCE','MARUTI','SUNPHARMA','TITAN','ULTRACEMCO','ASIANPAINT','NTPC','POWERGRID','ONGC','TATASTEEL','JSWSTEEL','WIPRO','HCLTECH','TECHM','ADANIENT','ADANIPORTS','COALINDIA','M&M'];

let cache = { at: 0, list: null, source: '', changes: { added: [], removed: [], on: null } };

function parse(csv) {
  const lines = csv.split(/\r?\n/).filter(Boolean);
  const head = lines.shift().split(',').map(s => s.trim().toLowerCase());
  if (head.indexOf('symbol') < 0) return [];
  const out = [];
  for (const ln of lines) {
    // company names can hold commas, so read from the right: Symbol is 3rd from the end
    const cells = ln.split(',');
    const sym = (cells[cells.length - 3] || '').trim();
    if (sym) out.push(sym);
  }
  return Array.from(new Set(out));
}

async function getUniverse() {
  const now = Date.now();
  if (cache.list && now - cache.at < 6 * 3600 * 1000) return cache;

  // last list saved in the database, if there is one
  const saved = await store.get('nifty200:list');
  if (saved && !cache.list) {
    cache.list = saved.list;
    cache.changes = saved.changes || cache.changes;
  }

  for (const u of URLS) {
    try {
      const r = await fetch(u, { headers: UA });
      if (!r.ok) continue;
      const list = parse(await r.text());
      if (list.length < 180 || list.length > 220) continue; // distrust a broken file
      if (cache.list) {
        const was = new Set(cache.list), is = new Set(list);
        const added = list.filter(s => !was.has(s));
        const removed = cache.list.filter(s => !is.has(s));
        if (added.length || removed.length) {
          cache.changes = { added, removed, on: new Date().toISOString().slice(0, 10) };
        }
      }
      cache.list = list;
      cache.at = now;
      cache.source = store.enabled() ? 'NSE live file + saved history' : 'NSE live file, no saved history';
      await store.set('nifty200:list', { list, changes: cache.changes });
      return cache;
    } catch (e) { /* try the next address */ }
  }
  if (!cache.list) {
    cache.list = BACKUP;
    cache.source = 'BACKUP list, NSE file unreachable';
    cache.at = now - 5 * 3600 * 1000;
  }
  return cache;
}

module.exports = { getUniverse };
