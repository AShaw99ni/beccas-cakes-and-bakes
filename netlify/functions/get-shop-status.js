const { getStore } = require('@netlify/blobs');

const { getContent, getProductMaps } = require('../lib/content');
const { canonicalUkLocal, parseUkLocal } = require('../lib/uk-time');

/* ── Handler ──────────────────────────────────────────────────────────────── */
exports.handler = async function (event) {
    if (event.httpMethod !== 'GET') {
        return { statusCode: 405, body: 'Method Not Allowed' };
    }

    try {
        const store = getStore({ name: 'shop', siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });

        // 1. Order window (canonical UK local "YYYY-MM-DDTHH:mm:ss")
        const { openFrom, closingAt } = await getContent('orderWindow');

        if (!openFrom || !closingAt) {
            throw new Error('order window is missing open/close values');
        }

        // 2. Auto-reset: if open_from has changed since last time, wipe sold counts.
        //    On the very first run last_open_from is null, which also triggers the reset.
        //    Compare canonical forms: values stored before the content API used a space
        //    ("2026-04-18 12:00:00"), and a format change alone must not wipe sold counts.
        const lastOpenFrom = await store.get('last_open_from');
        if (canonicalUkLocal(lastOpenFrom) !== openFrom) {
            await store.set('sold_counts', JSON.stringify({}));
            await store.set('last_open_from', openFrom);
        }

        // 3. Determine whether the order window is currently open
        const now = Date.now();
        const openMs = parseUkLocal(openFrom).getTime();
        const closeMs = parseUkLocal(closingAt).getTime();
        const windowOpen = now >= openMs && now <= closeMs;

        // 4. Read sold counts (after the potential reset above)
        const soldCountsRaw = await store.get('sold_counts');
        const soldCounts = soldCountsRaw ? JSON.parse(soldCountsRaw) : {};

        // 5. Fetch max_qty per product from the products sheet
        const { maxQtyMap } = await getProductMaps();

        // 6. Build per-product status
        const products = {};
        for (const [name, maxQty] of Object.entries(maxQtyMap)) {
            const soldQty = soldCounts[name] || 0;
            products[name] = {
                maxQty,
                soldQty,
                remaining: maxQty === null ? null : Math.max(0, maxQty - soldQty),
            };
        }

        return {
            statusCode: 200,
            headers: {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
            },
            body: JSON.stringify({ windowOpen, openFrom, closingAt, products }),
        };
    } catch (err) {
        console.error('get-shop-status error:', err);
        return {
            statusCode: 500,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ error: 'Could not fetch shop status' }),
        };
    }
};
