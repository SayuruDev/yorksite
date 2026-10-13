// Reads a York "View Active Course Timetables by Faculty" page (saved from the browser with
// Ctrl+S) into courses, and checks which sections fit around a schedule.
// Days are indexed 0 = Monday ... 6 = Sunday. Times are minutes from midnight.

const DAY_LETTERS = { M: 0, T: 1, W: 2, R: 3, F: 4, S: 5, U: 6 };

// Browsers save this page as UTF-16, so decode by byte-order mark rather than assuming UTF-8.
export function decodeHtml(buffer) {
  const bytes = new Uint8Array(buffer);
  let encoding = "utf-8";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  return new TextDecoder(encoding).decode(bytes);
}

// Which timetable a saved page is, e.g. { id: "FW2026AP", session: "FW2026" }. Browsers note the
// page's address at the top when saving ("saved from url=(0087)https://.../FW2026AP.html");
// otherwise fall back to the file name. One page per id: saving it again replaces the old one.
export function pageInfo(html, fileName = "") {
  const url = html.slice(0, 1000).match(/saved from url=\(\d+\)(\S+)/)?.[1];
  const id = (url ?? fileName).split(/[/\\?#]/).filter(Boolean).pop()?.replace(/\.html?$/i, "") || fileName;
  const m = id.match(/^([A-Z]{2})(\d{4})/i);
  return { id, session: m ? m[1].toUpperCase() + m[2] : id };
}

// Codes carry the academic year's first year: FW2026 = Fall/Winter 2026–27, SU2025 = Summer 2026
// (the summer that ends the 2025–26 year).
const SESSION_NAMES = { FW: (y) => `Fall/Winter ${y}–${String(+y + 1).slice(2)}`, SU: (y) => `Summer ${+y + 1}` };

export function sessionName(session) {
  const m = session.match(/^([A-Z]{2})(\d{4})$/);
  return (m && SESSION_NAMES[m[1]]?.(m[2])) ?? session;
}

// York uses dozens of term codes (F, F2, EW, Y, S1, SU...). Group them into the terms people plan
// by. Full-year (Y) courses run in both fall and winter, so they belong to both; full-summer
// courses (SU, S...) run all four months and get their own group.
export const TERM_GROUPS = [
  ["fall", "Fall"],
  ["winter", "Winter"],
  ["s1", "Summer S1"],
  ["s2", "Summer S2"],
  ["su", "Full summer (SU)"],
];

export function termGroups(term) {
  if (term === "Y") return ["fall", "winter"];
  if (/^S1/.test(term)) return ["s1"];
  if (/^S2/.test(term)) return ["s2"];
  if (/^(SU|S|SA|SF|ES)$/.test(term)) return ["su"];
  const letter = /^[ELR][FW]$/.test(term) ? term[1] : term[0]; // EW = winter, LF = fall...
  if (letter === "F") return ["fall"];
  if (letter === "W") return ["winter"];
  return [];
}

// The page is one big table. Row kinds, told apart by the first cell:
//  - course:  Fac | Dept | Term | Title (colspan 8)
//  - section: (colspan 3) | "1000 3.00 A" | Lang | Type | Meet | Cat.No. | times | Instructors | Notes
//  - extra meet of the section above (tutorial, lab...): (colspan 5) | Type | Meet | Cat.No. | times | ...
// "times" is a nested table with one row per meeting: Day | Time | Dur | Campus | Room.
export function parseCoursePage(html) {
  const courses = [];
  let course = null;
  let section = null;

  for (const row of tableRows(html)) {
    const cells = rowCells(row);
    if (!cells.length) continue;
    const colspan = Number(cells[0].attrs.match(/colspan="?(\d+)/i)?.[1] ?? 1);

    if (cells.length === 4 && /colspan="?8/i.test(cells[3].attrs)) {
      const [fac, dept, term, title] = cells.map((c) => text(c.html));
      course = { fac, dept, term, title, number: "", credits: "", sections: [] };
      section = null;
      courses.push(course);
    } else if (colspan === 3 && course && cells.length >= 7) {
      const [number, credits, letter = ""] = text(cells[1].html).split(/\s+/);
      if (!course.number) Object.assign(course, { number, credits });
      section = { section: letter, lang: text(cells[2].html), meets: [] };
      // A course header covers one course number; guard against a page that lists several.
      if (number !== course.number) {
        course = { ...course, number, credits, sections: [] };
        courses.push(course);
      }
      course.sections.push(section);
      section.meets.push(parseMeet(cells.slice(3)));
    } else if (colspan === 5 && section && cells.length >= 5) {
      section.meets.push(parseMeet(cells.slice(1)));
    }
  }
  return courses.filter((c) => c.number && c.sections.length);
}

// cells: Type | Meet | Cat.No. | times | Instructors | Notes
function parseMeet([type, meet, catNo, times, instructors, notes]) {
  const slots = [];
  for (const row of tableRows(times.html)) {
    const [day, time, dur, campus, room] = rowCells(row).map((c) => text(c.html));
    const [h, m] = (time ?? "").split(":").map(Number);
    const days = [...(day ?? "")].map((d) => DAY_LETTERS[d]).filter((d) => d !== undefined);
    if (!days.length || Number.isNaN(h) || !(+dur > 0)) {
      slots.push({ day: null, start: null, end: null, campus: campus ?? "", room: room ?? "" });
      continue;
    }
    const start = h * 60 + (m || 0);
    for (const d of days) slots.push({ day: d, start, end: start + +dur, campus: campus ?? "", room: room ?? "" });
  }
  return {
    type: text(type.html),
    meet: text(meet.html),
    catNo: text(catNo.html).split(/\s+/)[0] ?? "",
    // Cross-listed meets show every listing: "X50U02 (AP HUMA) B97G02 (AP ANCW)" -> ["AP/HUMA", "AP/ANCW"]
    crossList: [...text(catNo.html).matchAll(/\(([A-Z]{2})\s+([A-Z]+)\s*\)/g)].map((m) => `${m[1]}/${m[2]}`),
    instructors: text(instructors?.html ?? ""),
    notes: text(notes?.html ?? ""),
    slots,
  };
}

// ---------- fitting around a schedule ----------

// busy: { classes: [{ day, start, end }], blocked: ["<day>-<slot start>", ...] } with 30-min slots.
export function makeBusyCheck({ classes = [], blocked = [] }, slotMinutes = 30) {
  const blockedSet = new Set(blocked);
  return (slot) => {
    if (slot.day === null) return false; // online / no fixed time
    if (classes.some((c) => c.day === slot.day && c.start < slot.end && slot.start < c.end)) return true;
    for (let s = Math.floor(slot.start / slotMinutes) * slotMinutes; s < slot.end; s += slotMinutes) {
      if (blockedSet.has(`${slot.day}-${s}`)) return true;
    }
    return false;
  };
}

// A section fits if, for each kind of meeting it has (lecture, tutorial, lab...), at least one
// option of that kind is completely free. Returns the free options, or null if it doesn't fit.
export function fittingMeets(section, isBusy) {
  const byType = new Map();
  for (const meet of section.meets) {
    if (!byType.has(meet.type)) byType.set(meet.type, []);
    byType.get(meet.type).push(meet);
  }
  const picks = [];
  for (const options of byType.values()) {
    const free = options.filter((m) => !m.slots.some(isBusy));
    if (!free.length) return null;
    picks.push(...free);
  }
  return picks;
}

// How a section is taught, from its main meeting type (the first one listed, e.g. the lecture).
// Independent studies, placements, theses etc. have no format.
export const FORMATS = [
  ["in-person", "In person"],
  ["online", "Online"],
  ["blended", "Blended"],
];
const FORMAT_OF_TYPE = {
  LECT: "in-person", TUTR: "in-person", LAB: "in-person", SEMR: "in-person", STDO: "in-person", LGCL: "in-person", WKSP: "in-person",
  ONLN: "online", ONCA: "online", // ONCA: online with in-person tests
  BLEN: "blended", HYFX: "blended", // HYFX: attend in person or online
};

export function sectionFormat(section) {
  return FORMAT_OF_TYPE[section.meets[0]?.type] ?? null;
}

// The timetable pages don't list prerequisites (those are in course descriptions behind Passport
// York). Best guess: first-year (1000-level) courses rarely have any, unless a note says otherwise.
export function likelyNoPrereq(course) {
  if (!course.number.startsWith("1")) return false;
  return !course.sections.some((s) => s.meets.some((m) => /pre-?req/i.test(m.notes)));
}

export function courseCode(course) {
  return `${course.fac}/${course.dept} ${course.number} ${course.credits}`;
}

// ---------- tiny HTML table reader ----------
// Splits a table into its own rows and cells while skipping over any nested tables.

function tableRows(html) {
  const rows = [];
  const tag = /<(\/?)(table|tr)\b[^>]*>/gi;
  let depth = 0;
  let rowStart = -1;
  let tableDepth = null; // depth of the first table seen: its rows are the ones we want
  for (let m; (m = tag.exec(html)); ) {
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    if (name === "table") {
      if (closing) depth--;
      else {
        depth++;
        tableDepth ??= depth;
      }
    } else if (depth === tableDepth) {
      if (!closing) {
        if (rowStart >= 0) rows.push(html.slice(rowStart, m.index)); // unclosed <tr>
        rowStart = m.index + m[0].length;
      } else if (rowStart >= 0) {
        rows.push(html.slice(rowStart, m.index));
        rowStart = -1;
      }
    }
  }
  return rows;
}

function rowCells(rowHtml) {
  const cells = [];
  const tag = /<(\/?)(table|td|th)\b([^>]*)>/gi;
  let depth = 0;
  let cell = null;
  for (let m; (m = tag.exec(rowHtml)); ) {
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    if (name === "table") depth += closing ? -1 : 1;
    else if (depth === 0) {
      if (cell) cells.push({ attrs: cell.attrs, html: rowHtml.slice(cell.start, m.index) });
      cell = closing ? null : { attrs: m[3], start: m.index + m[0].length };
    }
  }
  if (cell) cells.push({ attrs: cell.attrs, html: rowHtml.slice(cell.start) });
  return cells;
}

const ENTITIES = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

function text(html) {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (all, e) => {
      if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1));
      return ENTITIES[e.toLowerCase()] ?? all;
    })
    .replace(/\s+/g, " ")
    .trim();
}
