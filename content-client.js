/* =============================================================================
   content-client.js — Becca's Cakes and Bakes
   How pages load content: from /api/content, never from the Google Sheet directly.

   BeccaContent.get(area)        → Promise of the normalised data (see
                                   netlify/lib/normalise.js for the shapes)
   BeccaContent.legacyRows(area) → Promise of rows shaped like the old Sheet CSV
                                   (same column names, string values), so existing
                                   page rendering code works unchanged. Pages move
                                   to the normalised shape in a later clean-up.
   Areas: products · events · gallery
   ============================================================================= */

(function (root) {
    var cache = {};

    function get(area) {
        if (!cache[area]) {
            cache[area] = fetch('/api/content/' + area)
                .then(function (res) {
                    if (!res.ok) throw new Error('Content API ' + res.status);
                    return res.json();
                })
                .then(function (body) { return body.data; })
                .catch(function (err) {
                    delete cache[area];   // allow a retry on the next call
                    throw err;
                });
        }
        return cache[area];
    }

    var bool = function (v) { return v ? 'TRUE' : 'FALSE'; };

    // Normalised record → old Sheet column names, per area
    var TO_LEGACY = {
        products: function (p) {
            var urls = (p.images || []).map(function (i) { return i.url; });
            return {
                name: p.name,
                category: p.category ? p.category.name : '',
                servings: p.servings || '',
                description: p.description || '',
                ingredients: p.ingredients || '',
                allergens: p.noAllergens ? 'None' : (p.allergens || []).join('|'),
                mayContain: (p.mayContain || []).join('|'),
                imageLink: '',
                image: urls[0] || '',
                gallery: urls.slice(1).join('|'),
                price: p.pricePence === null || p.pricePence === undefined ? '' : String(p.pricePence / 100),
                available: bool(p.available),
                hidden_from_allergens: bool(!p.showInAllergenGuide),
                hidden_from_shop: bool(!p.showInShop),
                max_qty: p.maxQty === null || p.maxQty === undefined ? '' : String(p.maxQty)
            };
        },
        events: function (e) {
            // "notice" was typed "IMPORTANT" in the Sheet; unknown/blank types were
            // dropped by the events page, so map them back to blank.
            var type = e.type === 'notice' ? 'IMPORTANT' : e.type === 'other' ? '' : e.type;
            return { date: e.date, type: type, title: e.title, time: e.time || '', location: e.location || '', note: e.note || '' };
        },
        gallery: function (g) {
            var date = '';
            if (g.date) {
                var d = g.date.split('-');           // "2025-09-15" → "(15/09/2025)"
                date = '(' + d[2] + '/' + d[1] + '/' + d[0] + ')';
            }
            return {
                name: g.name,
                flavour: g.flavour || '',
                category: g.category ? g.category.name : '',
                imageLink: '',
                image: g.image ? g.image.url : '',
                date: date
            };
        }
    };

    function toLegacyRows(area, data) {
        return data.map(TO_LEGACY[area]);
    }

    function legacyRows(area) {
        return get(area).then(function (data) { return toLegacyRows(area, data); });
    }

    var api = { get: get, legacyRows: legacyRows, toLegacyRows: toLegacyRows };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;   // tests
    else root.BeccaContent = api;
})(this);
