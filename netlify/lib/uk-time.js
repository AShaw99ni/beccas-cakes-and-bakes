/* =============================================================================
   uk-time.js — Europe/London local date-times (replaces 2 copies of parseUkLocal).
   ============================================================================= */

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

// "2026-04-18 12:00:00" / "2026-04-18T12:00" → canonical "2026-04-18T12:00:00".
// Returns null for anything that isn't a valid local date-time.
function canonicalUkLocal(value) {
    const m = String(value || '').trim().match(LOCAL_RE);
    if (!m) return null;
    return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}`;
}

// Parses a UK local date-time and returns the correct UTC Date, for both
// GMT (winter) and BST (summer, UTC+1).
function parseUkLocal(value) {
    const canonical = canonicalUkLocal(value);
    if (!canonical) throw new Error('Invalid datetime format: ' + value);
    const [yr, mo, dy, hr, mn, sc] = canonical.split(/[-T:]/).map(Number);

    // Treat the value as UTC first to get an approximate instant
    const approxUtc = new Date(Date.UTC(yr, mo - 1, dy, hr, mn, sc));

    // Find the Europe/London offset at that instant
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/London',
        timeZoneName: 'shortOffset',
    }).formatToParts(approxUtc);
    const tzName = (parts.find(p => p.type === 'timeZoneName') || {}).value || 'GMT';
    const match = tzName.match(/GMT([+-]\d+)?/);
    const offsetHours = match && match[1] ? parseInt(match[1], 10) : 0;

    // UK local = UTC + offset  →  UTC = UK local − offset
    return new Date(approxUtc.getTime() - offsetHours * 3600000);
}

module.exports = { canonicalUkLocal, parseUkLocal };
