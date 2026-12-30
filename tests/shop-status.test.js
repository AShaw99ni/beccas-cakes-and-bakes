// get-shop-status against the official local Blobs emulator, with content
// pre-loaded into lib/content.js's cache (no network).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BlobsServer } = require('@netlify/blobs/server');

const content = require('../netlify/lib/content');

let server;
let apiURL;

// get-shop-status calls getStore({ name, siteID, token }) with explicit credentials,
// which would go to the real Netlify API. Route every getStore call in this test
// process to the local emulator instead. Must run before the function is required,
// because it destructures getStore at load time.
// (The package's exports are read-only getters, so swap the cached module instead.)
const blobsPath = require.resolve('@netlify/blobs');
const realBlobs = require('@netlify/blobs');
const blobs = { ...realBlobs, getStore: opts => realBlobs.getStore({ ...opts, siteID: 'local', token: 'local', apiURL }) };
require.cache[blobsPath].exports = blobs;

test.before(async () => {
    server = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'blobs-')), port: 0, token: 'local' });
    const { port } = await server.start();
    apiURL = `http://localhost:${port}`;
});
test.after(() => server.stop());

const store = () => blobs.getStore({ name: 'shop' });

function setContent(orderWindow) {
    const at = Date.now();
    content._cache.set('orderWindow', { at, data: orderWindow });
    content._cache.set('products', { at, data: [
        { name: 'Brownie', pricePence: 1200, maxQty: 5 },
        { name: 'Cookie', pricePence: 300, maxQty: null },
    ] });
}

const handler = () => require('../netlify/functions/get-shop-status').handler({ httpMethod: 'GET' });

test('a stored open_from in the old "space" format does NOT wipe sold counts', async () => {
    await store().set('last_open_from', '2026-04-18 12:00:00');           // as stored before /api/content
    await store().set('sold_counts', JSON.stringify({ Brownie: 3 }));
    setContent({ openFrom: '2026-04-18T12:00:00', closingAt: '2026-04-22T12:00:00' });

    const res = await handler();
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.deepEqual(body.products.Brownie, { maxQty: 5, soldQty: 3, remaining: 2 });
    assert.deepEqual(body.products.Cookie, { maxQty: null, soldQty: 0, remaining: null });
    assert.equal(await store().get('sold_counts'), JSON.stringify({ Brownie: 3 }));
});

test('a genuinely new order window still resets sold counts', async () => {
    setContent({ openFrom: '2026-05-01T12:00:00', closingAt: '2026-05-05T12:00:00' });
    const body = JSON.parse((await handler()).body);
    assert.equal(body.products.Brownie.soldQty, 0);
    assert.equal(await store().get('last_open_from'), '2026-05-01T12:00:00');
});

test('windowOpen reflects the current time', async () => {
    setContent({ openFrom: '2020-01-01T00:00:00', closingAt: '2099-01-01T00:00:00' });
    assert.equal(JSON.parse((await handler()).body).windowOpen, true);
    setContent({ openFrom: '2020-01-01T00:00:00', closingAt: '2020-01-02T00:00:00' });
    assert.equal(JSON.parse((await handler()).body).windowOpen, false);
});
