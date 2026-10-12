// Turns OCR output (words with bounding boxes) from a schedule screenshot into classes.
// Handles two layouts:
//  - weekly grid: day names across the top, times down the left, class blocks in the columns
//  - list: one class meeting per row, e.g. "CS 101 LEC  MWF  9:00AM - 9:50AM  Room 204"
import { dedupe, parseDays } from "./schedule";

const DAY_WORD = /^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[.,:]?$/i;
const DAY_INDEX = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };
const COMPACT_DAYS = /^(?:M|Tu|T|W|Th|R|F|Sa|Su)+$/; // MWF, TTh, TuTh, TR ...
// Course codes are uppercase ("CS 101", "MATH200"); skip room/building words that look similar.
const COURSE_CODE = /\b(?!(?:AM|PM|ROOM|RM|HALL|BLDG|FLR)\b)([A-Z]{2,5})\s?-?\s?(\d{2,4}[A-Z]?)\b(?:\s*-?\s*(LEC|LAB|TUT|SEM|DIS|REC|PRA)\w*)?/;
// The colon is optional because OCR often drops it ("215" for 2:15).
const TIME = String.raw`(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?\s*m?\.?`;
const TIME_RANGE = new RegExp(String.raw`${TIME}\s*(?:-|to)\s*${TIME}`, "i");
const TIME_LABEL = new RegExp(String.raw`^${TIME}$`, "i");

// `image` is the original screenshot ({ width, height, data: RGBA }) at the same scale the OCR
// ran at; it's used to measure coloured class blocks in a grid.
export function scheduleFromOcrWords(rawWords, image) {
  const words = rawWords
    .map((w) => ({ ...w.bbox, text: normalize(w.text) }))
    .filter((w) => w.text)
    .map((w) => ({ ...w, cx: (w.x0 + w.x1) / 2, cy: (w.y0 + w.y1) / 2, h: w.y1 - w.y0 }));
  if (!words.length) return [];

  const headers = findDayHeaders(words);
  return dedupe(headers ? parseGrid(words, headers, image) : parseList(groupLines(words)));
}

// Clean a screenshot for OCR: greyscale, dark text on light, table grid lines and underlines
// erased, and light cell/block backgrounds washed out to white. Tesseract misreads text that
// touches table lines or sits on tinted backgrounds. Returns new RGBA data.
export function prepareForOcr({ width, height, data }) {
  const grey = new Float32Array(width * height);
  let total = 0;
  for (let i = 0; i < grey.length; i++) {
    grey[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    total += grey[i];
  }
  if (total / grey.length < 128) for (let i = 0; i < grey.length; i++) grey[i] = 255 - grey[i]; // dark mode

  // A line is a long run of dark pixels with light pixels a few pixels to either side of it.
  // Text strokes are too short, and the inside of a filled dark block isn't light on either
  // side, so neither gets erased.
  const minLength = Math.max(40, Math.round(width / 25));
  const reach = Math.max(4, Math.round(width / 250)) + 1;
  const dark = (i) => grey[i] < 140;
  const erase = new Uint8Array(grey.length);
  for (const horizontal of [true, false]) {
    const [outer, inner] = horizontal ? [height, width] : [width, height];
    const idx = horizontal ? (o, n) => o * width + n : (o, n) => n * width + o;
    const light = (o, n) => o < 0 || o >= outer || !dark(idx(o, n));
    for (let o = 0; o < outer; o++) {
      for (let n = 0; n < inner; ) {
        if (!dark(idx(o, n))) { n++; continue; }
        let end = n;
        while (end < inner && dark(idx(o, end))) end++;
        if (end - n >= minLength) {
          let clear = 0;
          for (let k = n; k < end; k++) if (light(o - reach, k) && light(o + reach, k)) clear++;
          if (clear > (end - n) * 0.6) {
            for (let k = n; k < end; k++) {
              for (let d = -1; d <= 1; d++) if (o + d >= 0 && o + d < outer) erase[idx(o + d, k)] = 1; // + antialiased fringe
            }
          }
        }
        n = end;
      }
    }
  }

  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < grey.length; i++) {
    // Light backgrounds (tinted cells and blocks) -> white; text keeps its darkness.
    const g = grey[i];
    const v = erase[i] || g >= 215 ? 255 : g <= 160 ? g : 160 + ((g - 160) * 95) / 55;
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}

function normalize(text) {
  return text
    .replace(/[–—−]/g, "-")
    .replace(/(\d)[.,;](\d{2})/g, "$1:$2") // OCR often reads 9:00 as 9.00
    .trim();
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

// Cluster words into text lines by vertical position, left to right within a line.
function groupLines(words) {
  const lineGap = median(words.map((w) => w.h)) * 0.6;
  const lines = [];
  for (const w of [...words].sort((a, b) => a.cy - b.cy)) {
    const line = lines.find((l) => Math.abs(l.cy - w.cy) < lineGap);
    if (line) {
      line.words.push(w);
      line.cy = (line.cy * (line.words.length - 1) + w.cy) / line.words.length;
    } else lines.push({ cy: w.cy, words: [w] });
  }
  return lines
    .map((l) => {
      l.words.sort((a, b) => a.x0 - b.x0);
      return {
        text: l.words.map((w) => w.text).join(" "),
        y0: Math.min(...l.words.map((w) => w.y0)),
        y1: Math.max(...l.words.map((w) => w.y1)),
      };
    })
    .sort((a, b) => a.y0 - b.y0);
}

// ---------- time helpers ----------

function to24(h, m, suffix) {
  if (suffix === "p" && h < 12) h += 12;
  if (suffix === "a" && h === 12) h = 0;
  return h * 60 + m;
}

// Parse "9:00AM - 9:50AM", "1-2:15pm", "13:00 - 14:15", "11:30 - 12:20" into minutes.
function findTimeRange(text) {
  // OCR sometimes drops the dash: "1:00 2:15 PM".
  text = text.replace(/(\d:\d{2}\s*(?:[ap]\.?m\.?)?)\s+(?=\d{1,2}:?\d{2})/i, "$1 - ");
  const m = text.match(TIME_RANGE);
  if (!m) return null;
  const [match, h1, m1 = "0", s1, h2, m2 = "0", s2] = m;
  const sh = +h1, sm = +m1, eh = +h2, em = +m2;
  if (sh > 23 || eh > 23 || sm > 59 || em > 59) return null;

  const startSuffix = s1?.toLowerCase();
  const endSuffix = s2?.toLowerCase();
  let end = endSuffix ? to24(eh, em, endSuffix) : eh < 8 ? to24(eh, em, "p") : to24(eh, em);
  let starts;
  if (startSuffix) starts = [to24(sh, sm, startSuffix)];
  else if (sh > 12) starts = [to24(sh, sm)];
  else starts = [to24(sh, sm, "a"), to24(sh, sm, "p")]; // pick whichever gives a sensible length
  const start = starts.filter((s) => end - s >= 10 && end - s <= 300).sort((a, b) => b - a)[0];
  if (start == null) return null;
  return { start, end, match };
}

// ---------- day helpers ----------

function findDayHeaders(words) {
  const dayWords = words.filter((w) => DAY_WORD.test(w.text));
  // Day headers of a grid sit on one row; a list layout has day names stacked vertically.
  let best = null;
  for (const w of dayWords) {
    const row = dayWords.filter((o) => Math.abs(o.cy - w.cy) < w.h * 1.5);
    const days = new Map();
    for (const o of row) {
      const day = DAY_INDEX[o.text.slice(0, 3).toLowerCase()];
      if (!days.has(day)) days.set(day, o);
    }
    if (days.size >= 3 && (!best || days.size > best.size)) best = days;
  }
  if (!best) return null;
  return [...best.entries()].map(([day, w]) => ({ day, cx: w.cx, y1: w.y1 })).sort((a, b) => a.cx - b.cx);
}

function findDays(text) {
  const days = new Set();
  for (const token of text.split(/[\s,/&]+/)) {
    const clean = token.replace(/[.:]$/, "");
    if (DAY_WORD.test(clean)) days.add(DAY_INDEX[clean.slice(0, 3).toLowerCase()]);
    else if (COMPACT_DAYS.test(clean) && clean.length > 1) parseDays(clean).forEach((d) => days.add(d));
    else if (/^[MTWRF]$/.test(clean)) parseDays(clean).forEach((d) => days.add(d));
  }
  return [...days].sort((a, b) => a - b);
}

function courseName(text) {
  const m = text.match(COURSE_CODE);
  if (!m) return null;
  return [m[1].toUpperCase(), m[2].toUpperCase(), m[3]?.toUpperCase()].filter(Boolean).join(" ");
}

// ---------- list layout ----------

function parseList(lines) {
  const classes = [];
  let headingDays = []; // from a line that is just "Monday" etc.
  // Course title carried down to the meeting rows below it. A course code always replaces it;
  // a plain-text line (e.g. "Intro to Psychology") only does once a meeting row has used it,
  // so descriptions under a title don't overwrite it.
  let label = null;
  let labelUsed = false;

  for (const { text } of lines) {
    const range = findTimeRange(text);
    const rest = range ? text.replace(range.match, " ") : text;
    const name = courseName(rest);
    if (name) {
      label = name;
      labelUsed = false;
    }

    if (!range) {
      const onlyDays = rest.split(/[\s,]+/).every((t) => DAY_WORD.test(t));
      if (onlyDays) headingDays = findDays(rest);
      else if (!name && /[a-z]{3}/i.test(rest) && (!label || labelUsed)) {
        label = rest.trim();
        labelUsed = false;
      }
      continue;
    }

    const days = findDays(rest);
    const meetingDays = days.length ? days : headingDays;
    if (!meetingDays.length) continue;

    labelUsed = true;
    for (const day of meetingDays) classes.push({ name: label ?? "Class", location: "", day, start: range.start, end: range.end });
  }
  return classes;
}

// ---------- grid layout ----------

function parseGrid(words, headers, image) {
  const headerBottom = Math.max(...headers.map((h) => h.y1));
  const colWidth = headers.length > 1 ? (headers.at(-1).cx - headers[0].cx) / (headers.length - 1) : 200;
  const gridLeft = headers[0].cx - colWidth / 2;
  const body = words.filter((w) => w.y0 > headerBottom);

  const timeAt = fitTimeAxis(groupLines(body.filter((w) => w.x1 < gridLeft + colWidth * 0.15)));
  const lineHeight = median(body.map((w) => w.h));

  const classes = [];
  for (const header of headers) {
    const colWords = body.filter(
      (w) => w.x1 >= gridLeft + colWidth * 0.15 && nearestHeader(headers, w.cx) === header,
    );
    for (const entry of groupEntries(groupLines(colWords), lineHeight)) {
      let { start, end } = entry.range ?? {};
      if (start == null) {
        if (!timeAt) continue;
        // Best: measure the block's coloured background. Otherwise guess from the text position.
        const block = image && blockExtent(image, header.cx, colWidth * 0.35, entry.top, entry.bottom);
        if (block) {
          start = roundTo(timeAt(block.top), 5);
          end = roundTo(timeAt(block.bottom), 5);
        } else {
          start = roundTo(timeAt(entry.top) - 5, 30); // text sits a little below the block's top
          end = start + 60;
        }
        if (end <= start) continue;
      }
      classes.push({ name: entry.name, location: "", day: header.day, start, end, hasCode: entry.hasCode });
    }
  }
  // If OCR missed the course code in one block ("LEC" instead of "CS 101 LEC"), borrow the
  // name from a block on another day at the same time that contains it.
  return classes.map(({ hasCode, ...c }) => {
    if (hasCode) return c;
    const match = classes.find((o) => o.hasCode && o.start === c.start && o.end === c.end && o.name.includes(c.name));
    return match ? { ...c, name: match.name } : c;
  });
}

function nearestHeader(headers, x) {
  return headers.reduce((best, h) => (Math.abs(h.cx - x) < Math.abs(best.cx - x) ? h : best));
}

// Find the top and bottom of the filled block behind a class's text by scanning up and down
// from the text while rows keep the block's background colour (stepping over thin grid lines).
// Returns null for unfilled (white) blocks.
function blockExtent({ width, height, data }, cx, halfWidth, textTop, textBottom) {
  const xs = [];
  for (let x = Math.max(0, Math.round(cx - halfWidth)); x <= Math.min(width - 1, Math.round(cx + halfWidth)); x += 2) xs.push(x);
  const pixel = (x, y) => {
    const i = (Math.round(y) * width + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };

  // Background = most common colour around the text.
  const counts = new Map();
  for (let y = Math.max(0, textTop); y <= Math.min(height - 1, textBottom); y += 2) {
    for (const x of xs) {
      const [r, g, b] = pixel(x, y);
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  if (!counts.size) return null;
  const key = [...counts.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const bin = [(key >> 10) * 8 + 4, ((key >> 5) & 31) * 8 + 4, (key & 31) * 8 + 4];
  const distance = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]);
  // Exact background colour: average of the pixels in the winning bin.
  const bg = [0, 0, 0];
  let n = 0;
  for (let y = Math.max(0, textTop); y <= Math.min(height - 1, textBottom); y += 2) {
    for (const x of xs) {
      const p = pixel(x, y);
      if (distance(p, bin) <= 12) {
        bg[0] += p[0], bg[1] += p[1], bg[2] += p[2];
        n++;
      }
    }
  }
  bg.forEach((_, i) => (bg[i] /= n));
  if (distance(bg, [255, 255, 255]) < 12) return null; // white: nothing to measure

  // Light tints (e.g. pale pink vs white) differ by only ~30, so match tightly.
  const matches = (y) => {
    let hits = 0;
    for (const x of xs) if (distance(pixel(x, y), bg) < 10) hits++;
    return hits > xs.length * 0.6;
  };
  const maxGap = Math.max(3, Math.round(height / 300));
  const scan = (from, step) => {
    let edge = from - step;
    for (let y = from, gap = 0; y >= 0 && y < height; y += step) {
      if (matches(y)) {
        edge = y;
        gap = 0;
      } else if (++gap > maxGap) break;
    }
    return edge;
  };
  const top = scan(Math.round(textTop) - 1, -1);
  const bottom = scan(Math.round(textBottom) + 1, 1);
  // Measured to the outside of the block's edge lines, so they land on the grid lines.
  return { top: top - 0.5, bottom: bottom + 1.5 };
}

// Split one column's text lines into class blocks: a new block starts after a vertical gap,
// or when a second course code shows up.
function groupEntries(lines, lineHeight) {
  const entries = [];
  let current = null;
  let prevBottom = -Infinity;
  for (const line of lines) {
    const range = findTimeRange(line.text);
    const rest = range ? line.text.replace(range.match, " ").trim() : line.text;
    const code = courseName(rest);
    const gap = line.y0 - prevBottom > lineHeight * 2;
    prevBottom = line.y1;

    if (!current || gap || (code && current.hasCode) || (range && current.range)) {
      if (current) entries.push(current);
      current = { name: null, hasCode: false, range: null, top: line.y0, bottom: line.y1 };
    }
    current.bottom = line.y1;
    if (range) current.range = range;
    if (code && !current.hasCode) {
      current.name = code;
      current.hasCode = true;
    } else if (!current.name && /[a-z]{3}/i.test(rest)) current.name = rest;
  }
  if (current) entries.push(current);
  // Blocks with neither a name nor a time are stray text, not classes.
  return entries.filter((e) => e.hasCode || (e.name && e.range)).map((e) => ({ ...e, name: e.name ?? "Class" }));
}

// Map y position to minutes using the time labels down the left edge. Single times
// ("8:00", "9 AM", "10") sit on their grid line; ranges ("10:00 - 10:30") sit mid-row.
function fitTimeAxis(lines) {
  const labels = [];
  for (const { text, y0, y1 } of lines) {
    const y = (y0 + y1) / 2;
    const range = findTimeRange(text);
    if (range && range.end - range.start <= 120) {
      labels.push({ y, start: range.start, span: range.end - range.start });
      continue;
    }
    const m = text.replace(/\s+/g, "").match(TIME_LABEL);
    if (!m) continue;
    const [, h, min = "0", suffix] = m;
    if (+h > 23 || +min > 59) continue;
    labels.push({ y, start: to24(+h, +min, suffix?.toLowerCase()), ambiguous: !suffix && +h >= 1 && +h <= 12 });
  }

  // On an axis of ranges, a lone time is a range whose end OCR missed: it's mid-row too.
  const spans = labels.filter((l) => l.span).map((l) => l.span);
  const offset = spans.length >= labels.length / 2 ? median(spans) / 2 : 0;
  // "9:00" without am/pm could be morning or evening; try both and let the fit decide.
  const points = labels.flatMap((l, label) => {
    const minutes = l.start + offset;
    return l.ambiguous ? [{ label, y: l.y, minutes }, { label, y: l.y, minutes: minutes + 720 }] : [{ label, y: l.y, minutes }];
  });

  // Find the line through two labels that the most other labels agree with (within 8 min),
  // so misread labels ("0:00" for 10:00) are ignored, then least-squares fit those labels.
  let best = null;
  for (const p of points) {
    for (const q of points) {
      if (q.y <= p.y || q.minutes <= p.minutes) continue;
      const slope = (q.minutes - p.minutes) / (q.y - p.y);
      const fits = points.filter((r) => Math.abs(p.minutes + slope * (r.y - p.y) - r.minutes) <= 8);
      const count = new Set(fits.map((r) => r.label)).size;
      if (!best || count > best.count) best = { count, fits };
    }
  }
  if (!best || best.count < 2) return null;

  const fit = best.fits;
  const my = fit.reduce((s, p) => s + p.y, 0) / fit.length;
  const mm = fit.reduce((s, p) => s + p.minutes, 0) / fit.length;
  const slope = fit.reduce((s, p) => s + (p.y - my) * (p.minutes - mm), 0) / fit.reduce((s, p) => s + (p.y - my) ** 2, 0);
  return (y) => mm + slope * (y - my);
}

function roundTo(minutes, step) {
  return Math.round(minutes / step) * step;
}
