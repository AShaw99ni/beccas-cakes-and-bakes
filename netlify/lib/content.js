/* =============================================================================
   content.js — the one way server code reads site content.

   getContent(area) returns the normalised shape (see normalise.js) from
   whichever source is live for that area. Phase 0: every area reads the
   Google Sheet. Later phases add the CMS as a source behind a per-area flag,
   without callers changing.
   ============================================================================= */

const { parseCSV } = require('./csv');
const { normaliseSheet, AREAS } = require('./normalise');

// Published Sheet tabs. Env vars win (PRODUCTS_CSV_URL / CONFIG_CSV_URL are already
// set in Netlify); the defaults are the public published URLs from site-config.js.
const SHEET_BASE = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vTcb8IWT6CYXEtl_EGSEyD0ww0bEaQgQvONoDZai5DF-3_Svt83stdQR2Esb89jd5OgJKTCGYDlguBa/pub?single=true&output=csv&gid=';
const SHEET_URLS = {
    products: process.env.PRODUCTS_CSV_URL || SHEET_BASE + '1774292445',
    orderWindow: process.env.CONFIG_CSV_URL || SHEET_BASE + '222824032',
    events: process.env.EVENTS_CSV_URL || SHEET_BASE + '478510148',
    gallery: process.env.STORY_CSV_URL || SHEET_BASE + '28611426',
};

// Which source each area reads. Phase 0: all Sheet. (Phase 1 moves this to a
// flags blob editable from the admin.)
const SOURCES = { products: 'sheet', orderWindow: 'sheet', events: 'sheet', gallery: 'sheet' };

// Short per-instance cache so one page view's several function calls
// don't each re-download the Sheet.
const CACHE_MS = 30 * 1000;
const cache = new Map();

async function fetchSheet(area) {
    const res = await fetch(SHEET_URLS[area], { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Sheet fetch failed for ${area}: HTTP ${res.status}`);
    return normaliseSheet(area, parseCSV(await res.text()));
}

async function getContent(area) {
    if (!AREAS.includes(area)) throw new Error('Unknown content area: ' + area);
    const hit = cache.get(area);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

    const data = await fetchSheet(area);   // SOURCES[area] is always 'sheet' in Phase 0
    cache.set(area, { at: Date.now(), data });
    return data;
}

const getSource = area => SOURCES[area];

// Helpers for the order functions, which (until the products cutover) key
// prices, stock limits and sold counts by product *name*.
async function getProductMaps() {
    const products = await getContent('products');
    const priceMap = {};   // name → price in pence
    const maxQtyMap = {};  // name → max units, or null for unlimited
    for (const p of products) {
        if (p.pricePence !== null) priceMap[p.name] = p.pricePence;
        maxQtyMap[p.name] = p.maxQty;
    }
    return { priceMap, maxQtyMap };
}

module.exports = { getContent, getSource, getProductMaps, AREAS, _cache: cache };
