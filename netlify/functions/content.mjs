// Public content API: GET /api/content (all areas) or /api/content/:area
// Returns the normalised shape from lib/normalise.js, whichever source is live.
import content from '../lib/content.js';

const { getContent, getSource, AREAS } = content;

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
});

export default async (req) => {
    if (req.method !== 'GET') return json(405, { error: 'Method Not Allowed' });

    // Read the area from the path itself ("/api/content/products" → "products");
    // route params proved unreliable for unknown values in local dev.
    const area = new URL(req.url).pathname.replace(/^\/api\/content\/?/, '').replace(/\/$/, '') || null;
    if (area && !AREAS.includes(area)) return json(404, { error: 'Unknown content area' });

    try {
        const areas = area ? [area] : AREAS;
        const results = await Promise.all(areas.map(getContent));
        const body = area
            ? { area, source: getSource(area), data: results[0] }
            : Object.fromEntries(areas.map((a, i) => [a, results[i]]));

        return json(200, body, {
            // Sheet-backed: cache at Netlify's edge for 60s so Sheet edits still show
            // within a minute; serve stale for up to 5 min while refreshing.
            'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=60, stale-while-revalidate=300',
            'Netlify-Cache-Tag': 'content',
            'Cache-Control': 'public, max-age=0, must-revalidate',
        });
    } catch (err) {
        console.error('content API error:', err);
        return json(502, { error: 'Could not load content' }, { 'Cache-Control': 'no-store' });
    }
};

export const config = { path: ['/api/content', '/api/content/:area'] };
