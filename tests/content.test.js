// Run with: npm test
// Fixtures in tests/fixtures are copies of the published Sheet tabs (2026-12-30),
// with the imageLink column blanked (those Drive originals can carry GPS data).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { parseCSV, parseRows } = require('../netlify/lib/csv');
const { canonicalUkLocal, parseUkLocal } = require('../netlify/lib/uk-time');
const { normaliseSheet, galleryDate, eventType } = require('../netlify/lib/normalise');
const { toLegacyRows } = require('../content-client');

const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', name + '.csv'), 'utf8');
const normalised = area => normaliseSheet(area, parseCSV(fixture(area)));

/* ── The parsers the pages used before /api/content (copied verbatim in spirit) ── */
function oldParseCSVRow(line) {
    const result = [];
    let cur = '', inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
            else inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
            result.push(cur); cur = '';
        } else { cur += ch; }
    }
    result.push(cur);
    return result;
}
// shop.html / allergen-advice.html / gallery.html / our-story.html
function oldPageParse(text) {
    const lines = text.trim().split('\n');
    const headers = oldParseCSVRow(lines[0]);
    return lines.slice(1).map(line => {
        const vals = oldParseCSVRow(line);
        const obj = {};
        headers.forEach((h, i) => { obj[h.trim()] = (vals[i] || '').trim(); });
        return obj;
    }).filter(r => r.name);
}
// upcoming-events.html
function oldEventsParse(text) {
    const lines = text.trim().split('\n');
    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
    return lines.slice(1).map(line => {
        const cols = [];
        let cur = '', inQuote = false;
        for (const ch of line) {
            if (ch === '"') { inQuote = !inQuote; }
            else if (ch === ',' && !inQuote) { cols.push(cur.trim()); cur = ''; }
            else { cur += ch; }
        }
        cols.push(cur.trim());
        const obj = {};
        headers.forEach((h, i) => { obj[h] = (cols[i] || '').replace(/^"|"$/g, '').trim(); });
        return obj;
    }).filter(ev => ev.date && ev.type && ev.title);
}

/* ── csv.js ──────────────────────────────────────────────────────────────── */
test('csv: quoted commas, escaped quotes, line breaks inside cells, CRLF', () => {
    const text = 'name,note\r\n"Cake, big","She said ""hi"""\r\n"Two\nlines",x\r\n';
    assert.deepEqual(parseRows(text), [['name', 'note'], ['Cake, big', 'She said "hi"'], ['Two\nlines', 'x']]);
});

test('csv: trims headers/values and drops all-blank rows', () => {
    assert.deepEqual(parseCSV(' name , price \n Brownie , 12 \n,\n,\n'), [{ name: 'Brownie', price: '12' }]);
});

test('csv: products fixture has 23 named rows out of ~1,000 lines', () => {
    // The padding rows aren't fully blank (an unticked checkbox column reads FALSE),
    // so they survive parseCSV; normalise drops them for having no name.
    assert.equal(parseCSV(fixture('products')).filter(r => r.name).length, 23);
    assert.equal(normalised('products').length, 23);
});

/* ── uk-time.js ──────────────────────────────────────────────────────────── */
test('uk-time: canonical form accepts space or T, optional seconds', () => {
    assert.equal(canonicalUkLocal('2026-04-18 12:00:00'), '2026-04-18T12:00:00');
    assert.equal(canonicalUkLocal('2026-04-18T12:00'), '2026-04-18T12:00:00');
    assert.equal(canonicalUkLocal('18/04/2026'), null);
    assert.equal(canonicalUkLocal(null), null);
});

test('uk-time: GMT in winter, BST in summer', () => {
    assert.equal(parseUkLocal('2026-01-10 12:00:00').toISOString(), '2026-01-10T12:00:00.000Z');
    assert.equal(parseUkLocal('2026-07-10T12:00:00').toISOString(), '2026-07-10T11:00:00.000Z');
});

/* ── normalise.js ────────────────────────────────────────────────────────── */
test('products: prices in pence, booleans, explicit "None" allergens', () => {
    const products = normalised('products');
    assert.equal(products.length, 23);
    const brownie = products.find(p => p.name === 'Chocolate Brownie');
    assert.equal(brownie.id, 'prd_chocolate-brownie');
    assert.equal(brownie.category.id, 'cat_traybakes-and-brownies');
    assert.ok(Number.isInteger(brownie.pricePence));
    assert.equal(typeof brownie.available, 'boolean');
    assert.ok(products.every(p => Array.isArray(p.allergens) && Array.isArray(p.mayContain)));
    assert.ok(products.every(p => !p.noAllergens || p.allergens.length === 0));
    assert.equal(new Set(products.map(p => p.id)).size, products.length, 'ids are unique');
});

test('products: thumbnail wins; Drive view link only used when there is no thumbnail', () => {
    const [p] = normaliseSheet('products', [{ name: 'A', image: 'thumb', imageLink: 'view' }]);
    assert.deepEqual(p.images, [{ url: 'thumb', alt: 'A' }]);
    const [q] = normaliseSheet('products', [{ name: 'B', image: '', imageLink: 'view' }]);
    assert.deepEqual(q.images, [{ url: 'view', alt: 'B' }]);
});

test('categories: "&" and "and" (and trailing spaces) share an id across products and gallery', () => {
    const productCats = new Set(normalised('products').map(p => p.category.id));
    const galleryCats = new Set(normalised('gallery').map(g => g.category && g.category.id));
    assert.ok(productCats.has('cat_traybakes-and-brownies'));
    assert.ok(galleryCats.has('cat_traybakes-and-brownies'));
    assert.ok(galleryCats.has('cat_cupcakes-and-muffins'));
});

test('events: types cleaned up ("stall " → stall, IMPORTANT → notice, blank → other)', () => {
    assert.equal(eventType('stall '), 'stall');
    assert.equal(eventType('IMPORTANT'), 'notice');
    assert.equal(eventType(''), 'other');
    const types = new Set(normalised('events').map(e => e.type));
    for (const t of types) assert.ok(['stall', 'order', 'tiktok', 'notice', 'other'].includes(t), t);
});

test('gallery: "(15/09/2025)" dates become ISO', () => {
    assert.equal(galleryDate('(15/09/2025)'), '2025-09-15');
    assert.equal(galleryDate('1/2/2025'), '2025-02-01');
    assert.equal(galleryDate('soon'), null);
});

test('orderWindow: canonical open/close times', () => {
    const w = normalised('orderWindow');
    assert.match(w.openFrom, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    assert.match(w.closingAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
});

/* ── Parity: new pipeline + legacy adapter == what pages parsed before ──── */
// Fields each page actually reads. Price compared as a number (12.5 vs "12.50").
const PRODUCT_FIELDS = ['name', 'category', 'servings', 'description', 'ingredients', 'allergens',
    'mayContain', 'available', 'hidden_from_allergens', 'hidden_from_shop', 'max_qty'];

const truthy = v => ['true', 'yes'].includes(String(v).toLowerCase());

test('parity: products', () => {
    const before = oldPageParse(fixture('products'));
    const after = toLegacyRows('products', normalised('products'));
    assert.equal(after.length, before.length);
    before.forEach((b, i) => {
        const a = after[i];
        for (const f of PRODUCT_FIELDS) {
            if (['available', 'hidden_from_allergens', 'hidden_from_shop'].includes(f)) {
                assert.equal(truthy(a[f]), truthy(b[f]), `${b.name}.${f}`);
            } else {
                assert.equal(a[f], b[f], `${b.name}.${f}`);
            }
        }
        assert.equal(parseFloat(a.price) || 0, parseFloat(b.price) || 0, `${b.name}.price`);
        assert.equal(a.image || a.imageLink, b.image || b.imageLink, `${b.name}.image`);
    });
});

test('parity: events (what upcoming-events.html shows), except the line-break bug it fixes', () => {
    const before = oldEventsParse(fixture('events'));
    const after = toLegacyRows('events', normalised('events')).filter(e => e.date && e.type && e.title);

    // Known bug in the old parser: a line break inside a note cut the note at the
    // first line, so the live page shows truncated notes for two events (Belfast
    // Fleadh, Belfast Mela). The rest became a phantom row with a sentence as its
    // date; the page silently dropped it because that date doesn't parse.
    const isoDate = /^\d{4}-\d{2}-\d{2}$/;
    const phantoms = before.filter(e => !isoDate.test(e.date));
    assert.equal(phantoms.length, 1, 'old parser produced one phantom event');
    const real = before.filter(e => isoDate.test(e.date));

    assert.equal(after.length, real.length);
    real.forEach((b, i) => {
        const a = after[i];
        for (const f of ['date', 'type', 'title', 'time', 'location']) assert.equal(a[f], b[f], `${b.title}.${f}`);
        if (a.note.includes('\n')) assert.equal(a.note.split('\n')[0], b.note, `${b.title}: old note was the first line only`);
        else assert.equal(a.note, b.note, `${b.title}.note`);
    });
    assert.equal(after.filter(e => e.note.includes('\n')).length, 2, 'two notes keep their full multi-line text');
});

test('parity: gallery', () => {
    const before = oldPageParse(fixture('gallery'));
    const after = toLegacyRows('gallery', normalised('gallery'));
    assert.equal(after.length, before.length);
    before.forEach((b, i) => {
        const a = after[i];
        assert.equal(a.name, b.name);
        assert.equal(a.flavour, b.flavour);
        assert.equal(a.category, b.category);
        assert.equal(a.image || a.imageLink, b.image || b.imageLink);
        assert.equal(galleryDate(a.date), galleryDate(b.date), `${b.name} date`);
    });
});
