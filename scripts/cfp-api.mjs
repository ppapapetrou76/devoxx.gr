// Helpers shared by the CFP sync scripts (sync-speakers.mjs, sync-schedule.mjs).
// Everything the CFP app sends is third-party text: it is flattened to one line, or to plain-text
// paragraphs, before it is stored.
export const api = process.env.CFP_API || 'https://dvgr27.cfp.dev/api/public';

// One line, no control characters: speaker text must not be read as a workflow command.
export const oneLine = (s) => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
export const warn = (msg) => console.log(process.env.GITHUB_ACTIONS ? `::warning::${oneLine(msg)}` : `warning: ${oneLine(msg)}`);

export const clean = (s) => (typeof s === 'string' && oneLine(s) ? oneLine(s) : undefined);

export async function getJson(path) {
  const res = await fetch(`${api}${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  }
  return entities[e.toLowerCase()] ?? m;
});

// HTML bio -> plain-text paragraphs. Paragraph, line-break and list boundaries become breaks; other
// tags and comments are dropped. A bare "<" that doesn't start a tag ("a < b") is kept as text.
// Bios are capped first, so a huge or malformed one can't stall the regular expressions below.
export function bioParagraphs(html) {
  if (typeof html !== 'string' || !html) return [];
  return decode(
    html.slice(0, 20_000)
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|\/ul|\/ol)\b[^>]*>/gi, '\n')
      .replace(/<\/?[a-z][^>]*>/gi, ''),
  )
    .split(/\n+/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

export const nameOf = (sp) => clean(sp.fullName)
  ?? ([clean(sp.firstName), clean(sp.lastName)].filter(Boolean).join(' ') || `Speaker ${sp.id}`);
