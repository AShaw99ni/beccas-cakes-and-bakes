/* =============================================================================
   normalise.js — Google Sheet rows → the content shape the CMS will produce.

   Every page and function reads this one shape (via /api/content or
   lib/content.js), whichever source is live. That is what lets the CMS launch
   dark and lets each area switch Sheet ⇄ CMS with a flag. See TECH-DESIGN-cms.md.

   Shapes (all areas):
     products:    [{ id, slug, name, category: {id,slug,name}, servings, description,
                     ingredients, allergens[], noAllergens, mayContain[], images: [{url,alt}],
                     pricePence, available, showInShop, showInAllergenGuide, maxQty, sortOrder }]
     events:      [{ id, date, type, title, time, location, note, sortOrder }]
     gallery:     [{ id, name, flavour, category: {id,slug,name}, image: {url,alt}|null,
                     date, sortOrder }]
     orderWindow: { openFrom, closingAt }   (canonical UK local "YYYY-MM-DDTHH:mm:ss" or null)
   ============================================================================= */

const crypto = require('crypto');
const { canonicalUkLocal } = require('./uk-time');

const EVENT_TYPES = ['stall', 'order', 'tiktok', 'notice'];

const slugify = s => String(s || '').toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const isTrue = v => ['true', 'yes', '1'].includes(String(v || '').trim().toLowerCase());

const pipeList = v => String(v || '').split('|').map(s => s.trim()).filter(Boolean);

const shortHash = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 10);

// "traybakes & brownies" and "traybakes and brownies " share one id; name keeps the original text
function category(raw) {
    const name = String(raw || '').trim();
    if (!name) return null;
    const slug = slugify(name);
    return { id: 'cat_' + slug, slug, name };
}

// Stable-ish ids for Sheet rows: prefix + base, de-duplicated with -2, -3…
function idMaker(prefix) {
    const seen = {};
    return base => {
        const key = prefix + (base || 'item');
        seen[key] = (seen[key] || 0) + 1;
        return seen[key] === 1 ? key : `${key}-${seen[key]}`;
    };
}

function products(rows) {
    const makeId = idMaker('prd_');
    return rows.filter(r => r.name).map((r, i) => {
        const allergenList = pipeList(r.allergens);
        const noAllergens = allergenList.length === 1 && allergenList[0].toLowerCase() === 'none';
        // Thumbnail first. The Drive "view" link is only a fallback when there's no
        // thumbnail: those originals can carry GPS data, so don't spread them further.
        const urls = [r.image || r.imageLink, ...pipeList(r.gallery)].filter(Boolean);
        const price = parseFloat(r.price);
        const maxQty = r.max_qty === '' || r.max_qty === undefined ? null : parseInt(r.max_qty, 10);
        return {
            id: makeId(slugify(r.name)),
            slug: slugify(r.name),
            name: r.name,
            category: category(r.category),
            servings: r.servings || '',
            description: r.description || '',
            ingredients: r.ingredients || '',
            allergens: noAllergens ? [] : allergenList,
            noAllergens,
            mayContain: pipeList(r.mayContain),
            images: urls.map(url => ({ url, alt: r.name })),
            pricePence: Number.isFinite(price) ? Math.round(price * 100) : null,
            available: isTrue(r.available),
            showInShop: !isTrue(r.hidden_from_shop),
            showInAllergenGuide: !isTrue(r.hidden_from_allergens),
            maxQty: Number.isInteger(maxQty) ? maxQty : null,
            sortOrder: (i + 1) * 10,
        };
    });
}

function eventType(raw) {
    const t = String(raw || '').trim().toLowerCase();
    if (t === 'important') return 'notice';
    return EVENT_TYPES.includes(t) ? t : 'other';
}

function events(rows) {
    const makeId = idMaker('evt_');
    return rows.filter(r => r.date && r.title).map((r, i) => ({
        id: makeId(`${r.date}-${slugify(r.title)}`),
        date: r.date,
        type: eventType(r.type),
        title: r.title,
        time: r.time || '',
        location: r.location || '',
        note: r.note || '',
        sortOrder: (i + 1) * 10,
    }));
}

// "(15/09/2025)" / "15/09/2025" → "2025-09-15"; null if unrecognised
function galleryDate(raw) {
    const m = String(raw || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (!m) return null;
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function gallery(rows) {
    const makeId = idMaker('gal_');
    return rows.filter(r => r.name).map((r, i) => {
        const url = r.image || r.imageLink || '';
        return {
            id: makeId(shortHash(url || `${r.name}|${i}`)),
            name: r.name,
            flavour: r.flavour || '',
            category: category(r.category),
            image: url ? { url, alt: r.name } : null,
            date: galleryDate(r.date),
            sortOrder: (i + 1) * 10,
        };
    });
}

function orderWindow(rows) {
    const row = rows[0] || {};
    return {
        openFrom: canonicalUkLocal(row.open_from),
        closingAt: canonicalUkLocal(row.closing_at),
    };
}

const NORMALISERS = { products, events, gallery, orderWindow };

function normaliseSheet(area, rows) {
    const fn = NORMALISERS[area];
    if (!fn) throw new Error('Unknown content area: ' + area);
    return fn(rows);
}

module.exports = { normaliseSheet, slugify, galleryDate, eventType, AREAS: Object.keys(NORMALISERS) };
