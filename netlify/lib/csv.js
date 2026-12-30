/* =============================================================================
   csv.js — one CSV parser for all server code (replaces 5 copies).
   RFC 4180: handles quoted fields containing commas, quotes ("") and line
   breaks, plus CRLF line endings. The old per-file parsers split on "\n"
   first, so a line break typed inside a Sheet cell corrupted every row after it.
   ============================================================================= */

// CSV text → array of rows, each an array of raw string cells
function parseRows(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') { cell += '"'; i++; }
                else inQuotes = false;
            } else {
                cell += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ',') {
            row.push(cell); cell = '';
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(cell); cell = '';
            rows.push(row); row = [];
        } else {
            cell += ch;
        }
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
}

// CSV text → array of objects keyed by trimmed header; values trimmed.
// Rows where every cell is blank (the Sheet pads tabs with ~1,000 of them) are dropped.
function parseCSV(text) {
    const rows = parseRows(text);
    if (rows.length < 2) return [];
    const headers = rows[0].map(h => h.trim());
    return rows.slice(1)
        .map(cells => {
            const obj = {};
            headers.forEach((h, i) => { if (h) obj[h] = (cells[i] || '').trim(); });
            return obj;
        })
        .filter(obj => Object.values(obj).some(v => v !== ''));
}

module.exports = { parseRows, parseCSV };
