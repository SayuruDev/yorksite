"use client";

import { useEffect, useMemo, useState } from "react";
import { DAYS, formatTime } from "@/lib/schedule";
import { REQUIREMENTS } from "@/lib/requirements";
import {
  courseCode,
  decodeHtml,
  fittingMeets,
  FORMATS,
  likelyNoPrereq,
  makeBusyCheck,
  pageInfo,
  sectionFormat,
  parseCoursePage,
  sessionName,
  TERM_GROUPS,
  termGroups,
} from "@/lib/courses";

const STORAGE_KEY = "electivesite:courses";
const EMPTY = { sources: [], courses: [] };
const PAGE_SIZE = 50;
const MEET_TYPES = { LECT: "Lecture", TUTR: "Tutorial", LAB: "Lab", SEMR: "Seminar", ONLN: "Online", BLEN: "Blended" };

// busy: { classes, blocked } from the timetable, or null until it has loaded.
export default function Electives({ busy }) {
  // Both are { sources: [{ id, session, name, count }], courses }. `bundled` is public/courses.json,
  // built from the pages in course-pages/; `uploaded` is pages uploaded here, kept in this browser.
  const [bundled, setBundled] = useState(EMPTY);
  const [uploaded, setUploaded] = useState(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState(null);
  const [reading, setReading] = useState(false);
  const [search, setSearch] = useState("");
  const [session, setSession] = useState("");
  const [term, setTerm] = useState("");
  const [subjects, setSubjects] = useState([]); // chosen dept codes, e.g. ["PHIL", "HIST"]
  const [requirement, setRequirement] = useState("");
  const [format, setFormat] = useState("");
  const [noPrereq, setNoPrereq] = useState(false);
  const [shown, setShown] = useState(PAGE_SIZE);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (saved?.courses && saved.sources.every((s) => s.id)) setUploaded(saved);
    } catch {}
    setLoaded(true);
    fetch("/courses.json")
      .then((res) => (res.ok ? res.json() : EMPTY))
      .then((json) => json?.courses && setBundled(json))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(uploaded));
    } catch {
      setMessage({ type: "error", text: "Your browser ran out of room to remember these courses — they'll work until you reload the page." });
    }
  }, [uploaded, loaded]);

  // An uploaded page replaces the bundled copy of the same page.
  const data = useMemo(() => {
    const ids = new Set(uploaded.sources.map((s) => s.id));
    return {
      sources: [...bundled.sources.filter((s) => !ids.has(s.id)), ...uploaded.sources],
      courses: [...bundled.courses.filter((c) => !ids.has(c.source)), ...uploaded.courses],
    };
  }, [bundled, uploaded]);

  async function onUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setMessage(null);
    setReading(true);
    try {
      const html = decodeHtml(await file.arrayBuffer());
      const { id, session } = pageInfo(html, file.name);
      const courses = parseCoursePage(html).map((c) => ({ ...c, session, source: id }));
      if (!courses.length) {
        setMessage({ type: "error", text: `Couldn't find any courses in ${file.name}. Save the faculty's course timetable page with Ctrl+S and upload that .html file.` });
        return;
      }
      // Uploading the same page again replaces its old courses; other pages are kept.
      setUploaded((prev) => ({
        sources: [...prev.sources.filter((s) => s.id !== id), { id, session, name: file.name, count: courses.length }],
        courses: [...prev.courses.filter((c) => c.source !== id), ...courses],
      }));
      setMessage({ type: "ok", text: `Loaded ${courses.length} courses (${sessionName(session)}) from ${file.name}.` });
      setShown(PAGE_SIZE);
    } catch (err) {
      console.error(err);
      setMessage({ type: "error", text: `Couldn't read ${file.name}.` });
    } finally {
      setReading(false);
    }
  }

  const sessions = useMemo(() => [...new Set(data.courses.map((c) => c.session))].sort(), [data]);
  const terms = useMemo(() => {
    const present = new Set(data.courses.filter((c) => !session || c.session === session).flatMap((c) => termGroups(c.term)));
    return TERM_GROUPS.filter(([id]) => present.has(id));
  }, [data, session]);
  const allSubjects = useMemo(() => [...new Set(data.courses.map((c) => c.dept))].sort(), [data]);

  const results = useMemo(() => {
    if (!busy) return [];
    const isBusy = makeBusyCheck(busy);
    const q = search.trim().toLowerCase();
    const req = REQUIREMENTS.find((r) => r.id === requirement);
    const out = [];
    for (const course of data.courses) {
      if (session && course.session !== session) continue;
      if (term && !termGroups(course.term).includes(term)) continue;
      if (subjects.length && !subjects.includes(course.dept)) continue;
      if (req && !req.matches(course)) continue;
      if (noPrereq && !likelyNoPrereq(course)) continue;
      if (q && !`${courseCode(course)} ${course.dept}${course.number} ${course.title}`.toLowerCase().includes(q)) continue;
      const sections = [];
      for (const section of course.sections) {
        if (format && sectionFormat(section) !== format) continue;
        const meets = fittingMeets(section, isBusy);
        if (!meets) continue;
        sections.push({ ...section, meets });
      }
      if (sections.length) out.push({ course, sections });
    }
    return out;
  }, [busy, data, session, term, subjects, requirement, format, noPrereq, search]);

  const hasSchedule = busy && (busy.classes.length || busy.blocked.length);
  // Thousands of courses fit an empty-ish schedule; only list them once the search is narrowed.
  const narrowed = Boolean(search.trim() || subjects.length || requirement || noPrereq);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="mr-auto text-lg font-semibold">Electives that fit</h2>
          <label
            className={`rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 ${
              reading ? "pointer-events-none opacity-60" : "cursor-pointer"
            }`}
          >
            {reading ? "Reading courses…" : "Upload course page"}
            <input type="file" accept=".html,.htm,text/html" className="sr-only" disabled={reading} onChange={onUpload} />
          </label>
          <button
            type="button"
            onClick={() => setUploaded(EMPTY)}
            disabled={!uploaded.courses.length}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-900"
          >
            Clear uploads
          </button>
        </div>
        {message && (
          <p className={`text-sm ${message.type === "error" ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>
            {message.text}
          </p>
        )}
        {data.sources.length > 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Loaded {data.sources.length} page{data.sources.length === 1 ? "" : "s"}: {data.sources.map((s) => `${s.name} (${sessionName(s.session)}, ${s.count} courses)`).join(", ")}.
          </p>
        ) : (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Open a faculty&apos;s page under &ldquo;View Active Course Timetables by Faculty&rdquo;, press <strong>Ctrl+S</strong> to save it, and put the
            .html file in the project&apos;s <code>course-pages</code> folder (loaded automatically when the site starts) — or upload it here.
          </p>
        )}
      </div>

      {data.courses.length > 0 && (
        <>
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-zinc-600 dark:text-zinc-400">Search</span>
              <input
                value={search}
                onChange={(e) => (setSearch(e.target.value), setShown(PAGE_SIZE))}
                placeholder="e.g. PHIL or psychology"
                className="w-56 rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </label>
            {sessions.length > 1 && (
              <Select
                label="Session"
                value={session}
                onChange={(v) => (setSession(v), setTerm(""), setShown(PAGE_SIZE))}
                options={sessions.map((s) => [s, sessionName(s)])}
              />
            )}
            <Select label="Term" value={term} onChange={(v) => (setTerm(v), setShown(PAGE_SIZE))} options={terms} />
            <Select
              label="Counts toward"
              value={requirement}
              onChange={(v) => (setRequirement(v), setShown(PAGE_SIZE))}
              options={REQUIREMENTS.map((r) => [r.id, r.label])}
            />
            <label className="flex flex-col gap-1">
              <span className="text-xs text-zinc-600 dark:text-zinc-400">Subjects</span>
              <select
                value=""
                onChange={(e) => (setSubjects((prev) => [...prev, e.target.value]), setShown(PAGE_SIZE))}
                className="rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              >
                <option value="" disabled>
                  Add a subject…
                </option>
                {allSubjects
                  .filter((d) => !subjects.includes(d))
                  .map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
              </select>
            </label>
            <Select label="Format" value={format} onChange={(v) => (setFormat(v), setShown(PAGE_SIZE))} options={FORMATS} />
            <label
              className="flex items-center gap-2 pb-2 text-zinc-600 dark:text-zinc-400"
              title="York's timetable doesn't list prerequisites, so this shows first-year (1000-level) courses, which rarely have any. Check the course description before enrolling."
            >
              <input type="checkbox" checked={noPrereq} onChange={(e) => (setNoPrereq(e.target.checked), setShown(PAGE_SIZE))} />
              No prerequisites (1000-level)
            </label>
          </div>

          {subjects.length > 0 && (
            <ul className="flex flex-wrap items-center gap-2">
              {subjects.map((d) => (
                <li key={d} className="flex items-center gap-1 rounded-full bg-zinc-200 py-1 pl-3 pr-1 text-sm dark:bg-zinc-800">
                  {d}
                  <button
                    type="button"
                    onClick={() => (setSubjects((prev) => prev.filter((x) => x !== d)), setShown(PAGE_SIZE))}
                    className="rounded-full px-2 text-zinc-500 hover:bg-zinc-300 hover:text-zinc-900 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                    aria-label={`Remove ${d}`}
                  >
                    ×
                  </button>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  onClick={() => (setSubjects([]), setShown(PAGE_SIZE))}
                  className="text-sm text-zinc-500 underline hover:text-zinc-900 dark:hover:text-zinc-100"
                >
                  Clear subjects
                </button>
              </li>
            </ul>
          )}

          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {results.length} course{results.length === 1 ? "" : "s"} fit{results.length === 1 ? "s" : ""} your schedule
            {!hasSchedule && " (you haven't added any classes or blocked times yet, so everything fits)"}.
            {" "}Tip: pick the term your timetable is for — a Winter course can&apos;t clash with a Fall class.
          </p>

          {!narrowed && results.length > 0 && (
            <p className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
              Pick a subject or requirement, or search for a course, to see the ones that fit.
            </p>
          )}

          {narrowed && <ul className="flex flex-col gap-3">
            {results.slice(0, shown).map(({ course, sections }, i) => (
              <li
                key={`${course.source}|${courseCode(course)}|${course.term}|${i}`}
                className="rounded-xl border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-950"
              >
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-semibold">{courseCode(course)}</span>
                  <span>{course.title}</span>
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {sessions.length > 1 && `${sessionName(course.session)} · `}
                    {termLabel(course.term)}
                  </span>
                  {REQUIREMENTS.filter((r) => r.matches(course)).map((r) => (
                    <span key={r.id} className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      {r.short}
                    </span>
                  ))}
                </div>
                <ul className="mt-2 flex flex-col gap-1 text-zinc-700 dark:text-zinc-300">
                  {sections.map((s, j) => (
                    <li key={j}>
                      <span className="font-medium">Section {s.section}</span>
                      {s.lang && s.lang !== "EN" ? ` (${s.lang})` : ""}: {describeMeets(s.meets)}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>}
          {narrowed && results.length > shown && (
            <button
              type="button"
              onClick={() => setShown((n) => n + PAGE_SIZE)}
              className="self-center rounded-lg border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              Show more ({results.length - shown} left)
            </button>
          )}
        </>
      )}
    </section>
  );
}

function termLabel(term) {
  const groups = termGroups(term);
  if (term === "Y") return "Full year";
  return TERM_GROUPS.find(([id]) => id === groups[0])?.[1] ?? term;
}

// "Lecture Wed 10:30am–12:20pm · Tutorial Wed 12:30pm–2:20pm (or 2 other times)"
function describeMeets(meets) {
  const byType = new Map();
  for (const m of meets) {
    if (!byType.has(m.type)) byType.set(m.type, []);
    byType.get(m.type).push(m);
  }
  return [...byType.entries()]
    .map(([type, options]) => {
      const name = MEET_TYPES[type] ?? type;
      const others = options.length > 1 ? ` (or ${options.length - 1} other time${options.length > 2 ? "s" : ""})` : "";
      return `${name} ${describeSlots(options[0].slots)}${others}`;
    })
    .join(" · ");
}

function describeSlots(slots) {
  const timed = slots.filter((s) => s.day !== null);
  if (!timed.length) return "— no set time";
  return timed.map((s) => `${DAYS[s.day]} ${formatTime(s.start)}–${formatTime(s.end)}`).join(", ");
}

function Select({ label, value, onChange, options }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-zinc-600 dark:text-zinc-400">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
      >
        <option value="">All</option>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
