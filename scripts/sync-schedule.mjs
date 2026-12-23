// Copies the schedule (days, rooms, slots and the talks placed in them) from the CFP app's public API
// into src/data/schedule.json.
// The daily "Sync speakers and schedule" workflow runs it next to sync-speakers.mjs;
// it can also be run by hand: npm run sync-schedule [-- --allow-drop]
//
// Why a copy: the API refuses requests from browsers on devoxx.gr (HTTP 403), so the page is built
// from this file.
//
// What is stored: session type names and durations exactly as the API gives them, times in the
// event's own time zone ("2027-04-15T08:15"; the API sends UTC), and per placed talk its id, title,
// plain-text description (paragraphs, like the speaker bios: render them as text, never set:html),
// track, level and speakers. A speaker also in src/data/speakers.json (matched by id) carries their
// slug; any other keeps the name and has no link. Favourites counts and everything else that changes
// without a real change to the schedule are left out, so two runs in a row give the same file.
//
// `overflow` slots are the API's live relay of another room's session (the Banquet); the flag is kept.
//
// The script writes nothing and exits non-zero if the API fails, if the list of days or any day is
// missing, empty or malformed, or if the talks placed in slots dropped to less than half of what the
// site has (pass --allow-drop to accept that). Zero placed talks is a normal state before the
// organisers have built the program; the number of slots is not checked.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, getJson, warn, clean, bioParagraphs, nameOf } from './cfp-api.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataFile = join(root, 'src/data/schedule.json');
const speakersFile = join(root, 'src/data/speakers.json');
const allowDrop = process.argv.includes('--allow-drop');

const readJson = (file, fallback) => readFile(file, 'utf8').then(JSON.parse, (err) => {
  if (err.code === 'ENOENT') return fallback;
  throw err;
});

const fail = (msg) => { throw new Error(msg); };
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Local wall-clock time in the event's zone: "2027-04-15T08:15".
const formatters = new Map();
function localTime(iso, zone) {
  if (typeof iso !== 'string' || Number.isNaN(Date.parse(iso))) fail(`not a time: ${JSON.stringify(iso)}`);
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }));
  }
  const p = Object.fromEntries(formatters.get(zone).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

const previous = await readJson(dataFile, { days: [] });
if (!Array.isArray(previous?.days)) fail('src/data/schedule.json has no "days" list; fix or delete it and run again');
const placedBefore = previous.days.reduce((n, d) => n + (d.slots ?? []).filter((s) => s.talk).length, 0);

const speakerFile = await readJson(speakersFile, { speakers: [] });
const slugById = new Map((speakerFile.speakers ?? []).map((s) => [s.id, s.slug]));

// The API lists its days itself; each link ends in the day's name ("thursday").
const index = await getJson('/schedules');
if (!isObject(index) || !Array.isArray(index.links) || !index.links.length) fail('schedules: no list of days');
const dayNames = index.links.map((l) => String(l?.href ?? '').replace(/\/+$/, '').split('/').pop());
for (const name of dayNames) if (!/^[a-z]{3,20}$/.test(name)) fail(`schedules: unexpected day name ${JSON.stringify(name)}`);
if (new Set(dayNames).size !== dayNames.length) fail('schedules: a day is listed twice');

const rooms = new Map();
const slotIds = new Set();
const unknownSpeakers = new Set();
let zone;

function convertSlot(raw, day) {
  const where = `day ${day}, slot ${raw?.id}`;
  if (!isObject(raw) || !Number.isInteger(raw.id)) fail(`day ${day}: a slot without a numeric id`);
  if (slotIds.has(raw.id)) fail(`${where}: listed twice`);
  slotIds.add(raw.id);
  if (!isObject(raw.room) || !Number.isInteger(raw.room.id) || !clean(raw.room.name)) fail(`${where}: no room`);
  if (!isObject(raw.sessionType) || !clean(raw.sessionType.name)) fail(`${where}: no session type`);
  const tz = clean(raw.timezone);
  if (!tz) fail(`${where}: no time zone`);
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { fail(`${where}: unknown time zone ${JSON.stringify(tz)}`); }
  if (zone && zone !== tz) fail(`${where}: time zone ${tz} differs from ${zone}`);
  zone = tz;
  const start = localTime(raw.fromDate, tz);
  const end = localTime(raw.toDate, tz);
  if (end <= start) fail(`${where}: ends before it starts`);

  const room = { id: raw.room.id, name: clean(raw.room.name), weight: Number.isInteger(raw.room.weight) ? raw.room.weight : 0 };
  const seen = rooms.get(room.id);
  if (seen && (seen.name !== room.name || seen.weight !== room.weight)) fail(`${where}: room ${room.id} is described two ways`);
  rooms.set(room.id, room);

  const slot = {
    id: raw.id,
    start,
    end,
    room: room.id,
    sessionType: {
      name: clean(raw.sessionType.name),
      duration: Number.isInteger(raw.sessionType.duration) ? raw.sessionType.duration : undefined,
      pause: raw.sessionType.pause === true,
    },
    overflow: raw.overflow === true,
    reserved: raw.reserved === true,
  };

  const p = raw.proposal;
  if (p != null) {
    if (!isObject(p) || !Number.isInteger(p.id) || !clean(p.title)) fail(`${where}: a talk without id or title`);
    const speakers = (Array.isArray(p.speakers) ? p.speakers : []).map((sp) => {
      if (!isObject(sp) || !Number.isInteger(sp.id)) fail(`${where}: a speaker without a numeric id`);
      const slug = slugById.get(sp.id);
      if (!slug) unknownSpeakers.add(sp.id);
      return { id: sp.id, name: nameOf(sp), slug };
    });
    slot.talk = {
      id: p.id,
      title: clean(p.title),
      description: bioParagraphs(p.description),
      track: clean(p.track?.name),
      level: clean(p.audienceLevel),
      speakers,
    };
  }
  return slot;
}

// Slots in time order, then room order; a day's date is the date of its first slot.
const bySlotOrder = (a, b) => a.start.localeCompare(b.start)
  || (rooms.get(a.room).weight - rooms.get(b.room).weight) || a.id - b.id;

const days = [];
for (const name of dayNames) {
  const raw = await getJson(`/schedules/${name}`);
  if (raw === null) fail(`day ${name}: the API sent no schedule (204)`);
  if (!Array.isArray(raw)) fail(`day ${name}: expected a list of slots`);
  if (!raw.length) fail(`day ${name}: no slots`);
  const slots = raw.map((s) => convertSlot(s, name)).sort(bySlotOrder);
  days.push({ id: name, date: slots[0].start.slice(0, 10), slots });
}
days.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

const placed = days.reduce((n, d) => n + d.slots.filter((s) => s.talk).length, 0);
if (placed < placedBefore / 2 && !allowDrop) {
  fail(`the API places ${placed} talks but the site has ${placedBefore}; nothing written (run with --allow-drop if that is right)`);
}

const schedule = {
  source: api,
  timezone: zone,
  rooms: [...rooms.values()].sort((a, b) => a.weight - b.weight || a.id - b.id),
  days,
};
await writeFile(`${dataFile}.tmp`, `${JSON.stringify(schedule, null, 2)}\n`);
await rename(`${dataFile}.tmp`, dataFile);

if (unknownSpeakers.size) {
  const ids = [...unknownSpeakers];
  warn(`${ids.length} speaker(s) in the schedule are not in speakers.json and have no link (ids ${ids.slice(0, 10).join(', ')}${ids.length > 10 ? ', ...' : ''})`);
}
const slotCount = days.reduce((n, d) => n + d.slots.length, 0);
console.log(`Schedule: ${days.length} days, ${slotCount} slots, ${placed} talks placed`);
