"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DAYS, formatTime } from "@/lib/schedule";
import { listings, REQUIREMENTS } from "@/lib/requirements";
import {
  courseCode,
  fittingMeets,
  FORMATS,
  likelyNoPrereq,
  makeBusyCheck,
  sectionFormat,
  sessionName,
  TERM_GROUPS,
  termGroups,
} from "@/lib/courses";

const EMPTY = { sources: [], courses: [] };
const PAGE_SIZE = 50;
// Nearly every course is one of these; the rest (0, 1.5, 8, 15...) are labs, placements and theses.
const CREDIT_OPTIONS = ["3.00", "6.00", "9.00"].map((c) => [c, `${+c} credits`]);
const MEET_TYPES = {
  LECT: "Lecture", TUTR: "Tutorial", LAB: "Lab", SEMR: "Seminar", STDO: "Studio", LGCL: "Language class", WKSP: "Workshop",
  ONLN: "Online", ONCA: "Online (in-person exams)", BLEN: "Blended", HYFX: "HyFlex",
  PRAC: "Practicum", ISTY: "Independent study", DIRD: "Directed reading", FDEX: "Field experience", INSP: "Placement",
  THES: "Thesis", FIEL: "Field course", COOP: "Co-op", RESP: "Research project",
};
const SECTIONS_PREVIEW = 2; // sections shown before "+ N more"

// busy: { classes, blocked } from the timetable, or null until it has loaded.
export default function Electives({ busy }) {
  // { sources, courses } from public/courses.json, built from the pages in course-pages/.
  const [data, setData] = useState(EMPTY);
  // { "FA/MUSI 1530": { prereq: false }, ... } from electives.yorku.dev — only present on this
  // computer (public/electives-list.json is built from external/ and kept out of git).
  const [electiveList, setElectiveList] = useState(null);
  const [session, setSession] = useState("");
  const [term, setTerm] = useState("");
  const [subjects, setSubjects] = useState([]); // chosen dept codes, e.g. ["PHIL", "HIST"]
  const [requirement, setRequirement] = useState("");
  const [format, setFormat] = useState("");
  const [credits, setCredits] = useState("");
  const [shown, setShown] = useState(PAGE_SIZE);

  useEffect(() => {
    fetch("/courses.json")
      .then((res) => (res.ok ? res.json() : EMPTY))
      .then((json) => json?.courses && setData(json))
      .catch(() => {});
    fetch("/electives-list.json")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => json?.courses && setElectiveList(json.courses))
      .catch(() => {});
  }, []);

  // The elective list's entry for a course, checking its cross-listings too.
  const listed = useCallback(
    (course) => {
      if (!electiveList) return null;
      for (const l of listings(course)) {
        const entry = electiveList[`${l} ${course.number}`];
        if (entry) return entry;
      }
      return null;
    },
    [electiveList],
  );

  const requirements = useMemo(
    () =>
      electiveList
        ? [{ id: "electives", label: "Electives", short: "Elective", matches: (c) => Boolean(listed(c)) }, ...REQUIREMENTS]
        : REQUIREMENTS,
    [electiveList, listed],
  );

  const sessions = useMemo(() => [...new Set(data.courses.map((c) => c.session))].sort(), [data]);
  const terms = useMemo(() => {
    const present = new Set(data.courses.filter((c) => !session || c.session === session).flatMap((c) => termGroups(c.term)));
    return TERM_GROUPS.filter(([id]) => present.has(id));
  }, [data, session]);
  const allSubjects = useMemo(() => [...new Set(data.courses.map((c) => c.dept))].sort(), [data]);

  const results = useMemo(() => {
    if (!busy) return [];
    const isBusy = makeBusyCheck(busy);
    const req = requirements.find((r) => r.id === requirement);
    const out = [];
    for (const course of data.courses) {
      if (session && course.session !== session) continue;
      if (term && !termGroups(course.term).includes(term)) continue;
      if (subjects.length && !subjects.includes(course.dept)) continue;
      if (req && !req.matches(course)) continue;
      if (credits && course.credits !== credits) continue;
      // Only courses anyone can take: the elective list knows from the course description;
      // otherwise guess from the level (1000-level rarely has prerequisites).
      const entry = listed(course);
      if (entry ? entry.prereq : !likelyNoPrereq(course)) continue;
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
  }, [busy, data, session, term, subjects, requirement, requirements, listed, format, credits]);

  const hasSchedule = busy && (busy.classes.length || busy.blocked.length);
  // Thousands of courses fit an empty-ish schedule; only list them once the search is narrowed.
  const narrowed = Boolean(subjects.length || requirement);

  return (
    <section className="flex flex-col gap-4">
      {data.courses.length > 0 && (
        <>
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <SubjectPicker
              options={allSubjects.filter((d) => !subjects.includes(d))}
              onPick={(d) => (setSubjects((prev) => [...prev, d]), setShown(PAGE_SIZE))}
            />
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
              options={requirements.map((r) => [r.id, r.label])}
            />
            <Select label="Format" value={format} onChange={(v) => (setFormat(v), setShown(PAGE_SIZE))} options={FORMATS} />
            <Select
              label="Credits"
              value={credits}
              onChange={(v) => (setCredits(v), setShown(PAGE_SIZE))}
              options={CREDIT_OPTIONS}
            />
          </div>

          {subjects.length > 0 && (
            <ul className="flex flex-wrap items-center gap-2">
              {subjects.map((d) => (
                <li key={d} className="flex items-center gap-1 rounded-full bg-violet-100 py-1 pl-3 pr-1 text-sm font-medium text-violet-800 dark:bg-violet-950 dark:text-violet-200">
                  {d}
                  <button
                    type="button"
                    onClick={() => (setSubjects((prev) => prev.filter((x) => x !== d)), setShown(PAGE_SIZE))}
                    className="rounded-full px-2 text-violet-500 hover:bg-violet-200 hover:text-violet-900 dark:hover:bg-violet-900 dark:hover:text-violet-100"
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
            {" "}Courses with prerequisites are hidden. For courses on the electives list that comes from their descriptions; for the rest it&apos;s a guess (1000-level only), so check the description before enrolling.
          </p>

          {!narrowed && results.length > 0 && (
            <p className="rounded-2xl border border-dashed border-violet-200 bg-violet-50/50 p-6 text-center text-sm text-violet-900/70 dark:border-violet-900 dark:bg-violet-950/30 dark:border-zinc-700 dark:text-zinc-400">
              Add a subject or pick a requirement to see the courses that fit.
            </p>
          )}

          {narrowed && <ul className="grid gap-3 md:grid-cols-2">
            {results.slice(0, shown).map(({ course, sections }, i) => (
              <CourseCard
                key={`${course.source}|${courseCode(course)}|${course.term}|${i}`}
                course={course}
                sections={sections}
                sessionLabel={!session && sessions.length > 1 ? sessionName(course.session) : null}
                tags={requirements.filter((r) => r.id !== requirement && r.matches(course))}
              />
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

// Colour accents per faculty (full class names so Tailwind keeps them).
const FACULTY_STYLES = {
  AP: { stripe: "border-l-violet-500", code: "text-violet-700 dark:text-violet-300" },
  FA: { stripe: "border-l-rose-500", code: "text-rose-700 dark:text-rose-300" },
  SC: { stripe: "border-l-emerald-500", code: "text-emerald-700 dark:text-emerald-300" },
  LE: { stripe: "border-l-orange-500", code: "text-orange-700 dark:text-orange-300" },
  HH: { stripe: "border-l-teal-500", code: "text-teal-700 dark:text-teal-300" },
  GL: { stripe: "border-l-fuchsia-500", code: "text-fuchsia-700 dark:text-fuchsia-300" },
  EU: { stripe: "border-l-lime-500", code: "text-lime-700 dark:text-lime-300" },
  SB: { stripe: "border-l-amber-500", code: "text-amber-700 dark:text-amber-300" },
  ED: { stripe: "border-l-cyan-500", code: "text-cyan-700 dark:text-cyan-300" },
};
const DEFAULT_FACULTY_STYLE = { stripe: "border-l-zinc-400", code: "text-zinc-700 dark:text-zinc-300" };

const TAG_STYLES = {
  electives: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  "bsc-non-science": "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  easy: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
};

// Term pill colours: fall amber, winter blue, full year violet, summer green.
const TERM_STYLES = {
  fall: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
  winter: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
  year: "bg-violet-500/15 text-violet-300 ring-violet-500/30",
  summer: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
};
const DOT_STYLES = { "in-person": "bg-zinc-400", online: "bg-sky-400", blended: "bg-violet-400", other: "bg-amber-400" };

function termStyle(term) {
  const groups = termGroups(term);
  if (groups.length === 2) return TERM_STYLES.year;
  if (groups[0] === "fall") return TERM_STYLES.fall;
  if (groups[0] === "winter") return TERM_STYLES.winter;
  return TERM_STYLES.summer;
}

function CourseCard({ course, sections, sessionLabel, tags }) {
  const style = FACULTY_STYLES[course.fac] ?? DEFAULT_FACULTY_STYLE;
  const [expanded, setExpanded] = useState(false);
  const hidden = sections.length - SECTIONS_PREVIEW;
  const visible = expanded || hidden <= 0 ? sections : sections.slice(0, SECTIONS_PREVIEW);
  return (
    <li
      className={`flex flex-col rounded-2xl border border-l-4 border-zinc-800 bg-zinc-900/80 shadow-lg shadow-black/20 transition hover:-translate-y-0.5 hover:border-zinc-700 hover:bg-zinc-900 ${style.stripe}`}
    >
      <div className="flex flex-col gap-1.5 p-4 pb-3">
        <div className="flex items-center gap-2">
          <span className={`font-mono text-xs font-semibold tracking-tight ${style.code}`}>
            {course.fac}/{course.dept} {course.number}
          </span>
          <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${termStyle(course.term)}`}>
            {sessionLabel ? `${sessionLabel} · ` : ""}
            {termLabel(course.term)}
          </span>
        </div>
        <h3 className="text-[15px] font-semibold leading-snug text-zinc-50">{course.title}</h3>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
          <span>{+course.credits} credits</span>
          <span className="text-zinc-600">•</span>
          <span>
            {sections.length} section{sections.length === 1 ? "" : "s"} fit
          </span>
          {tags.map((r) => (
            <span key={r.id} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${TAG_STYLES[r.id] ?? TAG_STYLES.electives}`}>
              {r.short}
            </span>
          ))}
        </div>
      </div>

      <ul className="flex flex-col gap-2 border-t border-zinc-800 px-4 py-3">
        {visible.map((sec, j) => (
          <li key={j} className="flex gap-3">
            <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md bg-zinc-800 px-1.5 text-xs font-bold text-zinc-100">
              {sec.section}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {meetGroups(sec.meets).map((g) => (
                <div key={g.type} className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs leading-6">
                  <span className="flex items-center gap-1.5 text-zinc-300">
                    <span className={`h-1.5 w-1.5 rounded-full ${DOT_STYLES[g.format]}`} />
                    {g.name}
                    {sec.lang && sec.lang !== "EN" && <span className="text-zinc-500">({sec.lang})</span>}
                  </span>
                  <span className="font-mono text-zinc-100">
                    {g.time}
                    {g.others > 0 && <span className="ml-1.5 font-sans text-zinc-500">+{g.others} option{g.others === 1 ? "" : "s"}</span>}
                  </span>
                </div>
              ))}
            </div>
          </li>
        ))}
      </ul>

      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="mt-auto flex items-center justify-center gap-1.5 rounded-b-2xl border-t border-zinc-800 py-2 text-xs font-semibold text-violet-300 transition hover:bg-violet-500/10"
        >
          <span className="flex h-4 w-4 items-center justify-center rounded border border-violet-400/60 text-[11px] leading-none">
            {expanded ? "−" : "+"}
          </span>
          {expanded ? "Show less" : `${hidden} more section${hidden === 1 ? "" : "s"}`}
        </button>
      )}
    </li>
  );
}

// One entry per kind of meeting (lecture, tutorial...), showing the first free option.
function meetGroups(meets) {
  const byType = new Map();
  for (const m of meets) {
    if (!byType.has(m.type)) byType.set(m.type, []);
    byType.get(m.type).push(m);
  }
  return [...byType.entries()].map(([type, options]) => ({
    type,
    name: MEET_TYPES[type] ?? type,
    format: sectionFormat({ meets: options }) ?? "other",
    time: describeSlots(options[0].slots),
    others: options.length - 1,
  }));
}

function describeSlots(slots) {
  const timed = slots.filter((s) => s.day !== null);
  if (!timed.length) return "no set time";
  return timed.map((s) => `${DAYS[s.day]} ${formatTime(s.start)}–${formatTime(s.end)}`).join(", ");
}

// Type to filter subject codes ("ph" -> PHIL, PHYS...); click one or press Enter to add it.
function SubjectPicker({ options, onPick }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = query.trim().toUpperCase();
  const matches = q ? [...options.filter((d) => d.startsWith(q)), ...options.filter((d) => !d.startsWith(q) && d.includes(q))] : options;

  function pick(d) {
    onPick(d);
    setQuery("");
    setActive(0);
  }

  function onKeyDown(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && open && matches[active]) {
      e.preventDefault();
      pick(matches[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <label className="relative flex flex-col gap-1">
      <span className="text-xs text-zinc-600 dark:text-zinc-400">Subjects</span>
      <input
        value={query}
        onChange={(e) => (setQuery(e.target.value), setActive(0), setOpen(true))}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        placeholder="Search subjects, e.g. PHIL"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        className="w-56 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-900 shadow-sm outline-none transition focus:border-violet-400 focus:ring-2 focus:ring-violet-200 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-violet-900"
      />
      {open && (
        <ul
          role="listbox"
          className="absolute top-full z-10 mt-1 max-h-64 w-56 overflow-y-auto rounded-md border border-zinc-300 bg-white py-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
        >
          {matches.length ? (
            matches.map((d, i) => (
              <li
                key={d}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => (e.preventDefault(), pick(d))}
                onMouseEnter={() => setActive(i)}
                className={`cursor-pointer px-3 py-1 ${i === active ? "bg-zinc-100 dark:bg-zinc-800" : ""}`}
              >
                {d}
              </li>
            ))
          ) : (
            <li className="px-3 py-1 text-zinc-500">No matching subject</li>
          )}
        </ul>
      )}
    </label>
  );
}

function Select({ label, value, onChange, options }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-zinc-600 dark:text-zinc-400">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-900 shadow-sm outline-none transition focus:border-violet-400 focus:ring-2 focus:ring-violet-200 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-violet-900"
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
