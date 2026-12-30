const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { getStore } = require('@netlify/blobs');

const { getContent, getProductMaps } = require('../lib/content');
const { parseUkLocal } = require('../lib/uk-time');

/* ── Handler ──────────────────────────────────────────────────────────────── */
exports.handler = async function (event) {
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
    }

    let payload;
    try {
        payload = JSON.parse(event.body);
    } catch {
        return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
    }

    const { name, email, collectionDate, items } = payload;

    if (!name || !email || !collectionDate || !items || !items.length) {
        return { statusCode: 400, body: JSON.stringify({ error: 'Missing required fields' }) };
    }

    // ── Server-side order window check ────────────────────────────────────────
    let config;
    try {
        config = await getContent('orderWindow');
        if (!config.openFrom || !config.closingAt) throw new Error('order window is missing open/close values');
    } catch (err) {
        console.error('Config fetch error:', err);
        return { statusCode: 503, body: JSON.stringify({ error: 'Could not verify order window. Please try again.' }) };
    }

    const now = Date.now();
    const openMs = parseUkLocal(config.openFrom).getTime();
    const closeMs = parseUkLocal(config.closingAt).getTime();
    const windowOpen = now >= openMs && now <= closeMs;

    if (!windowOpen) {
        return { statusCode: 403, body: JSON.stringify({ error: 'Orders are not currently open.' }) };
    }

    // ── Fetch authoritative prices + max_qty server-side ─────────────────────
    let priceMap, maxQtyMap;
    try {
        ({ priceMap, maxQtyMap } = await getProductMaps());
    } catch (err) {
        console.error('Product data fetch error:', err);
        return { statusCode: 503, body: JSON.stringify({ error: 'Could not verify product prices. Please try again.' }) };
    }

    // ── Per-product capacity check ────────────────────────────────────────────
    let soldCounts = {};
    try {
        const store = getStore({ name: 'shop', siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_TOKEN });
        const raw = await store.get('sold_counts');
        soldCounts = raw ? JSON.parse(raw) : {};
    } catch (err) {
        console.error('Blobs read error:', err);
        // Fail closed — without sold counts we can't enforce stock limits, and the
        // post-payment sold-count update would fail too.
        return { statusCode: 503, body: JSON.stringify({ error: 'Online orders are temporarily unavailable. Please try again shortly.' }) };
    }

    // Resolve each cart item against server price and check capacity
    const resolvedItems = [];
    const adjustments = {}; // products where requested qty exceeds remaining

    for (const item of items) {
        const serverPrice = priceMap[item.name];
        if (serverPrice === undefined) {
            return { statusCode: 400, body: JSON.stringify({ error: `"${item.name}" is not a recognised product.` }) };
        }

        const maxQty = maxQtyMap[item.name];
        if (maxQty !== null && maxQty !== undefined) {
            const currentSold = soldCounts[item.name] || 0;
            const remaining = maxQty - currentSold;
            if (remaining <= 0) {
                return { statusCode: 400, body: JSON.stringify({ error: `Sorry, "${item.name}" is no longer available.` }) };
            }
            if (item.quantity > remaining) {
                adjustments[item.name] = remaining;
            }
        }

        resolvedItems.push({ name: item.name, quantity: item.quantity, price: serverPrice });
    }

    // If any items need quantity adjustments, tell the client so it can update the cart
    if (Object.keys(adjustments).length > 0) {
        return {
            statusCode: 400,
            body: JSON.stringify({
                error: 'Some items in your basket weren\'t fully available. Your order has been adjusted — please review and try again.',
                adjustTo: adjustments,
            }),
        };
    }

    // ── Create Stripe session ─────────────────────────────────────────────────
    const formattedDate = new Date(collectionDate).toLocaleDateString('en-GB', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });

    try {
        const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            customer_email: email,
            line_items: resolvedItems.map(item => ({
                price_data: {
                    currency: 'gbp',
                    product_data: {
                        name: item.name,
                        description: 'Collection: ' + formattedDate,
                    },
                    unit_amount: item.price,
                },
                quantity: item.quantity,
            })),
            mode: 'payment',
            success_url: process.env.URL + '/order-success.html?session_id={CHECKOUT_SESSION_ID}',
            cancel_url: process.env.URL + '/order-cancel.html',
            metadata: {
                customerName: name,
                collectionDate: formattedDate,
            },
            payment_intent_data: {
                metadata: {
                    customerName: name,
                    collectionDate: formattedDate,
                },
            },
        });

        return {
            statusCode: 200,
            body: JSON.stringify({ url: session.url }),
        };
    } catch (err) {
        console.error('Stripe error:', err);
        return {
            statusCode: 500,
            body: JSON.stringify({ error: err.message }),
        };
    }
};
