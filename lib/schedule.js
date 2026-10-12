// Days are indexed 0 = Monday ... 6 = Sunday. Times are minutes from midnight.
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const ICS_DAYS = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 };

export function formatTime(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const suffix = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, "0")}${suffix}`;
}

export function parseSchedule(text, filename = "") {
  const looksLikeIcs = /\.ics$/i.test(filename) || text.includes("BEGIN:VCALENDAR");
  const classes = looksLikeIcs ? parseIcs(text) : parseCsv(text);
  return dedupe(classes);
}

export function dedupe(classes) {
  const seen = new Set();
  return classes.filter((c) => {
    const key = `${c.name}|${c.day}|${c.start}|${c.end}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------- ICS (calendar export) ----------

function parseIcs(text) {
  // Unfold continuation lines (lines starting with a space/tab belong to the previous line).
  const lines = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const classes = [];
  let event = null;

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      event = {};
    } else if (line === "END:VEVENT") {
      if (event) classes.push(...icsEventToClasses(event));
      event = null;
    } else if (event) {
      const colon = line.indexOf(":");
      if (colon === -1) continue;
      const [key] = line.slice(0, colon).split(";");
      event[key.toUpperCase()] = { raw: line.slice(0, colon), value: line.slice(colon + 1) };
    }
  }
  return classes;
}

function icsEventToClasses(event) {
  if (!event.DTSTART) return [];
  const start = parseIcsDate(event.DTSTART);
  const end = event.DTEND ? parseIcsDate(event.DTEND) : null;
  if (!start || !start.hasTime) return []; // skip all-day events

  const startMin = start.date.getHours() * 60 + start.date.getMinutes();
  const endMin = end ? end.date.getHours() * 60 + end.date.getMinutes() : startMin + 60;
  if (endMin <= startMin) return [];

  const name = unescapeIcs(event.SUMMARY?.value ?? "Class");
  const location = unescapeIcs(event.LOCATION?.value ?? "");

  let days = [weekdayIndex(start.date)];
  const byDay = event.RRULE?.value.match(/BYDAY=([^;]+)/);
  if (byDay) {
    const parsed = byDay[1]
      .split(",")
      .map((d) => ICS_DAYS[d.replace(/^[+-]?\d+/, "")])
      .filter((d) => d !== undefined);
    if (parsed.length) days = parsed;
  }

  return days.map((day) => ({ name, location, day, start: startMin, end: endMin }));
}

function parseIcsDate({ raw, value }) {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined || raw.includes("VALUE=DATE")) return { date: null, hasTime: false };
  // UTC times get converted to the viewer's local time; TZID/floating times are used as written.
  const date = z
    ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0)))
    : new Date(+y, +mo - 1, +d, +h, +mi, +(s ?? 0));
  return { date, hasTime: true };
}

function weekdayIndex(date) {
  return (date.getDay() + 6) % 7;
}

function unescapeIcs(s) {
  return s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}

// ---------- CSV ----------
// Expected columns (header names are flexible): Course, Days, Start, End, Location
// e.g.  CS 101, Mon/Wed/Fri, 9:00 AM, 9:50 AM, Room 204
//       MATH 200, TTh, 13:00, 14:15

function parseCsv(text) {
  const rows = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(splitCsvLine)
    .filter((r) => r.some((c) => c.trim()));
  if (!rows.length) return [];

  const header = rows[0].map((h) => h.toLowerCase().trim());
  const find = (...names) => header.findIndex((h) => names.some((n) => h.includes(n)));
  let col = {
    name: find("course", "class", "name", "subject", "title"),
    days: find("day"),
    start: find("start", "begin", "from"),
    end: find("end", "finish", "to"),
    location: find("location", "room", "where"),
  };
  let body = rows.slice(1);
  if (col.days === -1 || col.start === -1 || col.end === -1) {
    // No recognizable header: assume Course, Days, Start, End, Location.
    col = { name: 0, days: 1, start: 2, end: 3, location: 4 };
    body = rows;
  }

  const classes = [];
  for (const row of body) {
    const start = parseTime(row[col.start]);
    const end = parseTime(row[col.end]);
    const days = parseDays(row[col.days]);
    if (start == null || end == null || end <= start || !days.length) continue;
    const name = (row[col.name] ?? "").trim() || "Class";
    const location = col.location >= 0 ? (row[col.location] ?? "").trim() : "";
    for (const day of days) classes.push({ name, location, day, start, end });
  }
  return classes;
}

function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

export function parseTime(value) {
  if (!value) return null;
  const m = value.trim().toLowerCase().match(/^(\d{1,2})(?::?(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?$/);
  if (!m) return null;
  let h = +m[1];
  const min = +(m[2] ?? 0);
  if (m[3]) {
    const pm = m[3].startsWith("p");
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
  }
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

const DAY_WORDS = [
  ["monday", "mon", 0],
  ["tuesday", "tues", 1],
  ["tuesday", "tue", 1],
  ["wednesday", "wed", 2],
  ["thursday", "thurs", 3],
  ["thursday", "thur", 3],
  ["thursday", "thu", 3],
  ["friday", "fri", 4],
  ["saturday", "sat", 5],
  ["sunday", "sun", 6],
];

export function parseDays(value) {
  if (!value) return [];
  let s = value.toLowerCase().replace(/[^a-z]/g, "");
  const days = new Set();

  // Full or abbreviated words first ("Mon/Wed", "Tuesday Thursday").
  for (const [full, short, idx] of DAY_WORDS) {
    for (const token of [full, short]) {
      if (s.includes(token)) {
        days.add(idx);
        s = s.replaceAll(token, "");
      }
    }
  }
  // Then compact letter codes ("MWF", "TTh", "TR", "Su", "Sa").
  s = s.replaceAll("th", "R").replaceAll("tu", "t").replaceAll("su", "U").replaceAll("sa", "S");
  const letters = { m: 0, t: 1, w: 2, R: 3, r: 3, f: 4, S: 5, U: 6 };
  for (const ch of s) if (ch in letters) days.add(letters[ch]);

  return [...days].sort((a, b) => a - b);
}
