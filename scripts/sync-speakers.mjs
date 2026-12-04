// Copies the confirmed (accepted) speakers from the CFP app's public API into src/data/speakers.json,
// with a 240x240 WebP photo per speaker in public/images/speakers/.
// The daily "Sync speakers" workflow runs it and opens a pull request when anything changed;
// it can also be run by hand: npm run sync-speakers [-- --refresh-photos] [-- --allow-drop]
//
// Bios arrive as HTML written by the speakers. They are stored as plain-text paragraphs, and every
// field must be rendered as escaped text (never set:html), so the site shows no markup it did not write.
//
// Photos: downloaded again when the source URL changes, when the file is missing, or with
// --refresh-photos (a GitHub avatar keeps its URL when its owner changes the picture). A photo that
// cannot be fetched is a warning, not a failure: the speaker keeps the previous photo, or none.
// Photos of speakers no longer listed are deleted.
//
// The script writes nothing and exits non-zero if the API fails or answers in an unexpected shape,
// if the speaker list disagrees with the API's own count, or if the list shrank to less than half
// of what the site has (pass --allow-drop to accept that).
import { readFile, writeFile, mkdir, readdir, rm, rename, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const api = process.env.CFP_API || 'https://dvgr27.cfp.dev/api/public';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataFile = join(root, 'src/data/speakers.json');
const photoDir = join(root, 'public/images/speakers');
const photoUrl = (slug) => `/images/speakers/${slug}.webp`;
const allowDrop = process.argv.includes('--allow-drop');
const refreshPhotos = process.argv.includes('--refresh-photos');
const maxPhotoBytes = 5 * 1024 * 1024;
const photoFormats = new Set(['jpeg', 'png', 'webp', 'gif']);
// One line, no control characters: speaker text must not be read as a workflow command.
const oneLine = (s) => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
const warn = (msg) => console.log(process.env.GITHUB_ACTIONS ? `::warning::${oneLine(msg)}` : `warning: ${oneLine(msg)}`);

async function getJson(path) {
  const res = await fetch(`${api}${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

// The speakers endpoint is paged; read pages until one comes back empty (the API answers a page
// past the end with 204 No Content).
async function getSpeakers() {
  const size = 100;
  const all = [];
  for (let page = 0; page < 100; page++) {
    const batch = await getJson(`/speakers?page=${page}&size=${size}`);
    if (batch === null) return all;
    if (!Array.isArray(batch)) throw new Error('speakers: expected a list');
    if (!batch.length) return all;
    all.push(...batch);
  }
  throw new Error('speakers: more than 100 pages, giving up');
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
function bioParagraphs(html) {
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

const slugify = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const clean = (s) => (typeof s === 'string' && oneLine(s) ? oneLine(s) : undefined);
// A handle, accepting a pasted profile URL ("https://www.linkedin.com/in/jane/" -> "jane").
const handle = (s) => clean(s)
  ?.replace(/^https?:\/\/(www\.)?(linkedin\.com\/in|x\.com|twitter\.com|bsky\.app\/profile)\//i, '')
  .replace(/[/?#].*$/, '')
  .replace(/^@/, '');

// Profile links built from the handles the speakers entered. Anything that does not look like a
// plain handle is left out rather than turned into a link.
function socialLinks(sp) {
  const links = {};
  const li = handle(sp.linkedInUsername);
  if (li && /^[\w-]{2,100}$/.test(li)) links.linkedin = `https://www.linkedin.com/in/${li}/`;
  const x = handle(sp.twitterHandle);
  if (x && /^\w{1,15}$/.test(x)) links.x = `https://x.com/${x}`;
  const bsky = handle(sp.blueskyUsername);
  if (bsky && /^[a-z0-9][a-z0-9.-]{1,252}\.[a-z]{2,}$/i.test(bsky)) links.bluesky = `https://bsky.app/profile/${bsky}`;
  const masto = handle(sp.mastodonUsername)?.match(/^(\w{1,30})@([a-z0-9.-]+\.[a-z]{2,})$/i);
  if (masto) links.mastodon = `https://${masto[2]}/@${masto[1]}`;
  return links;
}

// Downloads a speaker-supplied image and writes the WebP through a temporary file, so a failure
// never leaves a broken photo in place of a good one.
async function savePhoto(source, slug) {
  const res = await fetch(source, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!res.url.startsWith('https://')) throw new Error(`redirected to a non-https address`);
  if (Number(res.headers.get('content-length')) > maxPhotoBytes) throw new Error('larger than 5 MB');
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > maxPhotoBytes) throw new Error('larger than 5 MB');
    chunks.push(chunk);
  }
  const input = Buffer.concat(chunks);
  const { format } = await sharp(input).metadata();
  if (!photoFormats.has(format)) throw new Error(`unsupported image format ${format}`);
  const target = join(photoDir, `${slug}.webp`);
  const tmp = `${target}.tmp`;
  try {
    await sharp(input, { animated: false }).rotate().resize({ width: 240, height: 240, fit: 'cover' })
      .webp({ quality: 80 }).toFile(tmp);
    await rename(tmp, target);
  } finally {
    await rm(tmp, { force: true });
  }
}

const exists = (path) => access(path).then(() => true, () => false);
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

// A missing data file means no speakers yet; a file that isn't the expected shape stops the sync.
const previousText = await readFile(dataFile, 'utf8').catch((err) => {
  if (err.code === 'ENOENT') return '{"speakers":[]}';
  throw err;
});
const previous = JSON.parse(previousText);
if (!Array.isArray(previous?.speakers)) {
  throw new Error('src/data/speakers.json has no "speakers" list; fix or delete it and run again');
}
const before = new Map(previous.speakers.map((s) => [s.id, s]));

const [listed, count, talkList] = await Promise.all([getSpeakers(), getJson('/speakers/count'), getJson('/talks')]);
const talks = talkList ?? []; // 204 No Content means no talks
if (!Array.isArray(talks)) throw new Error('talks: expected a list');
const byId = new Map();
for (const sp of listed) {
  if (!Number.isInteger(sp?.id)) throw new Error('speakers: a speaker without a numeric id');
  byId.set(sp.id, sp);
}
const rawSpeakers = [...byId.values()].sort((a, b) => a.id - b.id);
if (rawSpeakers.length !== Number(count)) {
  throw new Error(`the API lists ${rawSpeakers.length} distinct speakers but counts ${count}; nothing written`);
}
if (rawSpeakers.length < previous.speakers.length / 2 && !allowDrop) {
  throw new Error(`the API lists ${rawSpeakers.length} speakers but the site has ${previous.speakers.length}; ` +
    'nothing written (run with --allow-drop if that is right)');
}

const talksBySpeaker = new Map();
for (const t of talks) {
  for (const sp of t.speakers ?? []) {
    if (!talksBySpeaker.has(sp.id)) talksBySpeaker.set(sp.id, []);
    talksBySpeaker.get(sp.id).push({
      id: t.id,
      title: clean(t.title) ?? '',
      track: clean(t.track?.name),
      sessionType: clean(t.sessionType?.name),
    });
  }
}

const nameOf = (sp) => clean(sp.fullName)
  ?? ([clean(sp.firstName), clean(sp.lastName)].filter(Boolean).join(' ') || `Speaker ${sp.id}`);
const baseSlug = (sp) => slugify(nameOf(sp)) || `speaker-${sp.id}`;

// Slugs (page anchors and photo names) stay put: a known speaker keeps theirs while it still fits
// their name; new speakers get the plain slug, or slug-<id> if it is taken.
const slugs = new Set();
const slugOf = new Map();
for (const sp of rawSpeakers) {
  const old = before.get(sp.id)?.slug;
  const base = baseSlug(sp);
  if ((old === base || old === `${base}-${sp.id}`) && !slugs.has(old)) {
    slugOf.set(sp.id, old);
    slugs.add(old);
  }
}
for (const sp of rawSpeakers) {
  if (slugOf.has(sp.id)) continue;
  const base = baseSlug(sp);
  const slug = slugs.has(base) ? `${base}-${sp.id}` : base;
  slugOf.set(sp.id, slug);
  slugs.add(slug);
}

await mkdir(photoDir, { recursive: true });
const speakers = [];
let failed = 0;
for (const sp of rawSpeakers) {
  const name = nameOf(sp);
  const slug = slugOf.get(sp.id);

  const old = before.get(sp.id);
  const source = clean(sp.imageUrl);
  const target = photoUrl(slug);
  const hadPhoto = old?.photo === target && (await exists(join(root, 'public', target)));
  let photo;
  let photoSource;
  if (source && source.startsWith('https://')) {
    if (hadPhoto && old.photoSource === source && !refreshPhotos) {
      [photo, photoSource] = [old.photo, old.photoSource];
    } else {
      try {
        await savePhoto(source, slug);
        [photo, photoSource] = [target, source];
      } catch (err) {
        failed++;
        warn(`could not fetch the photo of ${name} (${source}): ${err.message}`);
        // Keep the previous photo with its own source, so the next run tries the new one again.
        if (hadPhoto) [photo, photoSource] = [old.photo, old.photoSource];
      }
    }
  }

  speakers.push({
    id: sp.id,
    slug,
    name,
    firstName: clean(sp.firstName),
    lastName: clean(sp.lastName),
    company: clean(sp.company),
    photo,
    photoSource,
    bio: bioParagraphs(sp.bio),
    links: socialLinks(sp),
    talks: (talksBySpeaker.get(sp.id) ?? []).sort((a, b) => a.id - b.id),
  });
}

// Stable order keeps the bot's diffs small: last name, then first name, then id.
speakers.sort((a, b) => collator.compare(a.lastName ?? a.name, b.lastName ?? b.name)
  || collator.compare(a.firstName ?? '', b.firstName ?? '')
  || a.id - b.id);

await writeFile(dataFile, `${JSON.stringify({ source: api, speakers }, null, 2)}\n`);

const keep = new Set(speakers.filter((s) => s.photo).map((s) => `${s.slug}.webp`));
for (const file of await readdir(photoDir)) {
  if (!keep.has(file)) await rm(join(photoDir, file), { force: true });
}

const added = speakers.filter((s) => !before.has(s.id)).length;
const removed = [...before.keys()].filter((id) => !byId.has(id)).length;
console.log(`${speakers.length} speakers, ${added} new, ${removed} removed` +
  `${failed ? `, ${failed} photo(s) could not be fetched` : ''}`);
