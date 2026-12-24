// Turns src/data/schedule.json (copied from the CFP app) into what the Schedule page draws.
// Everything shown comes from the data: names, times, rooms, formats. Nothing is hard-coded here
// except the wording of the status line and of open slots.

const hhmm = (iso) => iso.slice(11, 16);
const dayLabel = (date) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`));

// One hue per known track; any other track name gets a stable hue from its name.
const TRACK_HUE = {
  'Agentic Engineering & Tooling': 300,
  'People, Practices & Career': 20,
  'Development Practices': 225,
  'Architecture & Modernization': 150,
  'Java Language & Platform': 50,
  'Cloud Native, Data & Infrastructure': 262,
  'Front-end & UX': 340,
  'Security, Trust & Compliance': 185,
  'Mind the Geek': 120,
};
export const trackHue = (name) =>
  TRACK_HUE[name] ?? [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

// Descriptions arrive as plain-text paragraphs, list items marked with "- ".
export function proseBlocks(paragraphs = []) {
  const blocks = [];
  for (const p of paragraphs) {
    const item = p.startsWith('- ');
    const last = blocks[blocks.length - 1];
    if (item && last?.list) last.list.push(p.slice(2));
    else if (item) blocks.push({ list: [p.slice(2)] });
    else blocks.push({ text: p });
  }
  return blocks;
}

// Where each placed talk sits: talk id -> day, times and room of its own slot (not of a live relay).
// Talks are matched by id. A talk without a slot is not in the map.
export function talkSlots(schedule) {
  const roomName = new Map(schedule.rooms.map((r) => [r.id, r.name]));
  const slots = new Map();
  for (const day of schedule.days) {
    for (const s of day.slots) {
      if (!s.talk || s.overflow || slots.has(s.talk.id)) continue;
      slots.set(s.talk.id, { day: dayLabel(day.date), start: hhmm(s.start), end: hhmm(s.end), startIso: s.start, endIso: s.end, room: roomName.get(s.room) });
    }
  }
  return slots;
}

export function buildSchedule(schedule, speakersData) {
  const people = new Map(speakersData.speakers.map((s) => [s.id, s]));
  const roomName = new Map(schedule.rooms.map((r) => [r.id, r.name]));
  const talkIds = new Set();

  const days = schedule.days.map((day) => {
    // Rooms that host sessions get a column; a room with only breaks (the lobby) does not.
    const hosting = new Set(day.slots.filter((s) => !s.sessionType.pause).map((s) => s.room));
    const columns = schedule.rooms.filter((r) => hosting.has(r.id));
    const col = (id) => columns.findIndex((r) => r.id === id) + 2;

    const primary = day.slots.filter((s) => !s.overflow);
    const relays = new Map(); // primary slot id -> relay slots
    const loose = []; // relays that cannot join a neighbouring cell
    for (const s of day.slots.filter((x) => x.overflow)) {
      const src = primary
        .filter((p) => !p.sessionType.pause && p.start === s.start && p.end === s.end && col(p.room) >= 2)
        .sort((a, b) => Math.abs(col(a.room) - col(s.room)) - Math.abs(col(b.room) - col(s.room)))[0];
      if (src && Math.abs(col(src.room) - col(s.room)) === 1) relays.set(src.id, [...(relays.get(src.id) ?? []), s]);
      else loose.push({ slot: s, src });
    }

    const items = [];
    const seenPause = new Set();
    for (const s of primary) {
      const t = s.sessionType;
      const base = { id: s.id, start: hhmm(s.start), end: hhmm(s.end), startIso: s.start, endIso: s.end, type: t.name };
      if (t.pause) {
        const key = `${s.start}|${s.end}|${t.name}`;
        if (seenPause.has(key)) continue;
        seenPause.add(key);
        // A very long pause at the end of the day ("Safe travels home") is a line, not a block.
        items.push({ ...base, kind: t.duration >= 240 ? 'end' : 'pause', place: t.name === 'Afterparty' ? roomName.get(s.room) : '' });
        continue;
      }
      const rel = relays.get(s.id) ?? [];
      const cols = [s.room, ...rel.map((r) => r.room)].map(col).sort((a, b) => a - b);
      const place = { from: cols[0], to: cols[cols.length - 1] + 1, room: roomName.get(s.room), relay: rel.map((r) => roomName.get(r.room)) };
      if (s.talk) {
        talkIds.add(s.talk.id);
        const speakers = s.talk.speakers.map((sp) => {
          const full = people.get(sp.id);
          return { name: sp.name, slug: sp.slug ?? full?.slug ?? null, company: full?.company ?? '' };
        });
        items.push({ ...base, kind: 'talk', place, talk: { ...s.talk, speakers }, reserved: s.reserved });
      } else {
        items.push({ ...base, kind: 'open', place, reserved: s.reserved, set: t.name === 'Welcome' });
      }
    }
    for (const { slot, src } of loose) {
      items.push({
        id: slot.id, start: hhmm(slot.start), end: hhmm(slot.end), startIso: slot.start, endIso: slot.end,
        type: slot.sessionType.name, kind: 'relay',
        place: { from: col(slot.room), to: col(slot.room) + 1, room: roomName.get(slot.room), source: src ? roomName.get(src.room) : '' },
      });
    }

    // Open slots side by side at the same time become one block.
    const sorted = items.sort((a, b) => a.startIso.localeCompare(b.startIso) || (a.place?.from ?? 0) - (b.place?.from ?? 0));
    const merged = [];
    let run = null;
    for (const i of sorted) {
      const plain = i.kind === 'open' && !i.set && i.place.to - i.place.from === 1;
      if (plain && run && run.startIso === i.startIso && run.endIso === i.endIso && run.place.to === i.place.from) {
        run.count += 1;
        run.place = { ...run.place, to: i.place.to, room: '', relay: [], merged: true };
        continue;
      }
      const copy = { ...i, count: 1 };
      merged.push(copy);
      run = plain ? copy : null;
    }

    const shown = merged.filter((i) => i.kind !== 'end');
    const times = [...new Set(shown.flatMap((i) => [i.start, i.end]))].sort();
    return {
      id: day.id,
      date: day.date,
      label: dayLabel(day.date),
      name: dayLabel(day.date).split(' ')[0],
      short: dayLabel(day.date).split(' ').slice(1).join(' '),
      columns,
      items: shown,
      times,
      end: merged.find((i) => i.kind === 'end') ?? null,
    };
  });

  // Status line: how much of the program is placed. Welcome and reserved slots are not counted.
  const slots = schedule.days.flatMap((d) => d.slots).filter((s) => !s.sessionType.pause && !s.overflow && !s.reserved && s.sessionType.name !== 'Welcome');
  const placed = slots.filter((s) => s.talk).length;
  const state = placed === 0 ? 'none' : placed < slots.length ? 'some' : 'all';
  const tracks = [...new Set(schedule.days.flatMap((d) => d.slots.map((s) => s.talk?.track)).filter(Boolean))].sort();

  return { days, state, tracks, hasTalks: talkIds.size > 0, timezone: schedule.timezone };
}
