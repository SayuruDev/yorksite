"use client";

import { useEffect, useRef, useState } from "react";
import { DAYS, formatTime, parseDays, parseSchedule, parseTime } from "@/lib/schedule";
import { prepareForOcr, scheduleFromOcrWords } from "@/lib/ocrSchedule";

const STORAGE_KEY = "electivesite:timetable";
const SLOT_MINUTES = 30;
const ROW_HEIGHT = 28; // px per 30-minute slot
const DEFAULT_START_HOUR = 8;
const DEFAULT_END_HOUR = 21;
const IMAGE_FILE = /^image\/(png|jpeg|webp|gif)$/;

// Blocked keys are "<day>-<slot start in minutes>", e.g. "0-480" = Monday 8:00–8:30.
// Older saves used hourly keys ("0-8"); split those into two half-hour slots.
function migrateBlocked(keys) {
  return keys.flatMap((k) => {
    const [day, n] = k.split("-").map(Number);
    return n < 24 ? [`${day}-${n * 60}`, `${day}-${n * 60 + 30}`] : [k];
  });
}

// onChange({ classes, blocked }) is called whenever the schedule changes, so other parts of the
// page (the electives list) can check courses against it.
export default function Timetable({ onChange }) {
  const [classes, setClasses] = useState([]);
  const [blocked, setBlocked] = useState([]);
  const [showWeekend, setShowWeekend] = useState(false);
  const [message, setMessage] = useState(null);
  const [editing, setEditing] = useState(null); // index into classes of the class being edited
  const [uploading, setUploading] = useState(null); // OCR progress 0–1 while reading an image
  const [loaded, setLoaded] = useState(false);
  const drag = useRef(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (saved) {
        setClasses(saved.classes ?? []);
        setBlocked(migrateBlocked(saved.blocked ?? []));
        setShowWeekend(saved.showWeekend ?? false);
      }
    } catch {}
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ classes, blocked, showWeekend }));
    } catch {}
  }, [classes, blocked, showWeekend, loaded]);

  useEffect(() => {
    if (loaded) onChange?.({ classes, blocked });
  }, [classes, blocked, loaded, onChange]);

  useEffect(() => {
    const stop = () => (drag.current = null);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);

  const hasWeekendClass = classes.some((c) => c.day >= 5);
  const days = showWeekend || hasWeekendClass ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4];

  const startMin = Math.min(DEFAULT_START_HOUR * 60, ...classes.map((c) => Math.floor(c.start / 60) * 60));
  const endMin = Math.max(DEFAULT_END_HOUR * 60, ...classes.map((c) => Math.ceil(c.end / 60) * 60));
  const slots = Array.from({ length: (endMin - startMin) / SLOT_MINUTES }, (_, i) => startMin + i * SLOT_MINUTES);

  const blockedSet = new Set(blocked);

  function setCells(keys, value) {
    setBlocked((prev) => {
      const next = new Set(prev);
      for (const k of keys) value ? next.add(k) : next.delete(k);
      return [...next];
    });
  }

  // Cells, row labels and day headers all carry data-keys. Pressing one toggles its keys
  // (block if any are free, otherwise unblock); dragging applies the same action to whatever
  // the pointer passes over.
  function onPaintStart(e) {
    const keys = e.currentTarget.dataset.keys.split(",");
    e.preventDefault();
    const value = !keys.every((k) => blockedSet.has(k));
    drag.current = value;
    setCells(keys, value);
  }

  function onGridPointerMove(e) {
    if (drag.current === null) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-keys]");
    if (!el) return;
    const keys = el.dataset.keys.split(",").filter((k) => blockedSet.has(k) !== drag.current);
    if (keys.length) setCells(keys, drag.current);
  }

  async function onUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setMessage(null);

    let parsed;
    if (IMAGE_FILE.test(file.type)) {
      setUploading(0);
      try {
        const { words, image } = await readImage(file, setUploading);
        parsed = scheduleFromOcrWords(words, image);
      } catch (err) {
        console.error(err);
        setMessage({ type: "error", text: "Couldn't read that image. Check your internet connection (the text reader downloads once), or try a clearer screenshot." });
        return;
      } finally {
        setUploading(null);
      }
    } else {
      parsed = parseSchedule(await file.text(), file.name);
    }

    if (!parsed.length) {
      setMessage({ type: "error", text: `Couldn't find any classes in ${file.name}. Try a screenshot, a .ics calendar export, or a CSV (see format below).` });
      return;
    }
    setClasses(parsed);
    setMessage({
      type: "ok",
      text: `Loaded ${parsed.length} class meeting${parsed.length === 1 ? "" : "s"} from ${file.name}.${
        IMAGE_FILE.test(file.type) ? " Double-check the times — reading images isn't perfect." : ""
      }`,
    });
  }

  function onAddClass(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const name = form.get("name").trim() || "Class";
    const dayList = parseDays(form.get("days"));
    const start = parseTime(form.get("start"));
    const end = parseTime(form.get("end"));
    if (!dayList.length || start == null || end == null || end <= start) {
      setMessage({ type: "error", text: "Check the days and times — e.g. days “MWF” or “Tue/Thu”, times “9:00” and “10:15”." });
      return;
    }
    setClasses((prev) => [...prev, ...dayList.map((day) => ({ name, location: "", day, start, end }))]);
    setMessage(null);
    e.currentTarget.reset();
  }

  function removeClass(name) {
    setClasses((prev) => prev.filter((c) => c.name !== name));
    setEditing(null);
  }

  function deleteMeeting(index) {
    setClasses((prev) => prev.filter((_, i) => i !== index));
    setEditing(null);
  }

  function onSaveEdit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const start = parseTime(form.get("start"));
    const end = parseTime(form.get("end"));
    if (start == null || end == null || end <= start) {
      setMessage({ type: "error", text: "The end time has to be after the start time." });
      return;
    }
    const updated = {
      ...classes[editing],
      name: form.get("name").trim() || "Class",
      day: Number(form.get("day")),
      start,
      end,
    };
    setClasses((prev) => prev.map((c, i) => (i === editing ? updated : c)));
    setEditing(null);
    setMessage(null);
  }

  const courseNames = [...new Set(classes.map((c) => c.name))];

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white/80 p-4 shadow-sm backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/70">
        <div className="flex flex-wrap items-center gap-3">
          <label
            className={`btn-primary rounded-lg px-4 py-2 text-sm font-semibold ${
              uploading !== null ? "pointer-events-none opacity-60" : "cursor-pointer"
            }`}
          >
            {uploading !== null ? `Reading image… ${Math.round(uploading * 100)}%` : "Upload schedule"}
            <input
              type="file"
              accept=".ics,.csv,.txt,text/calendar,text/csv,image/png,image/jpeg,image/webp,image/gif"
              className="sr-only"
              disabled={uploading !== null}
              onChange={onUpload}
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
            <input
              type="checkbox"
              checked={showWeekend || hasWeekendClass}
              disabled={hasWeekendClass}
              onChange={(e) => setShowWeekend(e.target.checked)}
            />
            Show weekend
          </label>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={() => setBlocked([])}
              disabled={!blocked.length}
              className="rounded-lg border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              Clear blocked times
            </button>
            <button
              type="button"
              onClick={() => {
                setClasses([]);
                setEditing(null);
              }}
              disabled={!classes.length}
              className="rounded-lg border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              Clear classes
            </button>
          </div>
        </div>
        {message && (
          <p className={`text-sm ${message.type === "error" ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>
            {message.text}
          </p>
        )}
        <details className="text-sm text-zinc-600 dark:text-zinc-400">
          <summary className="cursor-pointer select-none">Supported files &amp; adding classes by hand</summary>
          <div className="mt-3 flex flex-col gap-3">
            <p>
              <strong>Image</strong> (PNG, JPG) — a screenshot of your timetable or class list.
              <br />
              <strong>.ics</strong> — the calendar export from your student portal, Google Calendar or Outlook.
              <br />
              <strong>.csv</strong> — columns <code>Course, Days, Start, End</code>, e.g.{" "}
              <code>CS 101, MWF, 9:00 AM, 9:50 AM</code>
            </p>
            <form onSubmit={onAddClass} className="flex flex-wrap items-end gap-2">
              <Field name="name" label="Course" placeholder="CS 101" />
              <Field name="days" label="Days" placeholder="MWF or Tue/Thu" />
              <Field name="start" label="Start" placeholder="9:00 AM" />
              <Field name="end" label="End" placeholder="10:15 AM" />
              <button type="submit" className="rounded-lg bg-zinc-200 px-3 py-1.5 text-zinc-900 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700">
                Add class
              </button>
            </form>
          </div>
        </details>
      </section>

      <div className="flex flex-wrap items-center gap-4 text-sm text-zinc-600 dark:text-zinc-400">
        <span className="flex items-center gap-2">
          <span className="inline-block h-4 w-4 rounded border-l-4 border-sky-400 bg-blue-900" /> Class
        </span>
        <span className="flex items-center gap-2">
          <span className="blocked-cell inline-block h-4 w-4 rounded" /> Blocked by you
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-4 w-4 rounded border border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-900" /> Free
        </span>
        <span className="text-zinc-500">
          Click or drag over half-hours to block them. Click or drag down the times on the left (e.g. 8:00 → 9:00) to block them every day, or click a day to block it all.
        </span>
      </div>

      {editing !== null && classes[editing] && (
        <form
          key={editing}
          onSubmit={onSaveEdit}
          className="flex flex-wrap items-end gap-2 rounded-xl border border-zinc-300 bg-zinc-50 p-4 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        >
          <span className="w-full font-semibold">Edit class</span>
          <Field name="name" label="Course" defaultValue={classes[editing].name} />
          <label className="flex flex-col gap-1">
            <span className="text-xs">Day</span>
            <select
              name="day"
              defaultValue={classes[editing].day}
              className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-900 shadow-sm outline-none transition focus:border-violet-400 focus:ring-2 focus:ring-violet-200 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-violet-900"
            >
              {DAYS.map((name, i) => (
                <option key={name} value={i}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <Field name="start" label="Start" type="time" defaultValue={toInputTime(classes[editing].start)} />
          <Field name="end" label="End" type="time" defaultValue={toInputTime(classes[editing].end)} />
          <div className="flex gap-2">
            <button type="submit" className="btn-primary rounded-lg px-3 py-1.5 font-semibold">
              Save
            </button>
            <button
              type="button"
              onClick={() => deleteMeeting(editing)}
              className="rounded-lg border border-red-300 px-3 py-1.5 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950"
            >
              Delete
            </button>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto rounded-2xl border border-zinc-200/80 shadow-sm dark:border-zinc-800">
        <div
          className="grid min-w-[36rem] select-none bg-white dark:bg-zinc-900"
          style={{ gridTemplateColumns: `4.5rem repeat(${days.length}, minmax(0, 1fr))`, touchAction: "none" }}
          onPointerMove={onGridPointerMove}
        >
          <div className="border-b border-zinc-200 dark:border-zinc-800" />
          {days.map((d) => (
            <div
              key={d}
              data-keys={slots.map((s) => `${d}-${s}`).join(",")}
              onPointerDown={onPaintStart}
              className="cursor-pointer border-b border-l border-zinc-200 bg-violet-50/70 py-2 text-center text-sm font-semibold text-violet-900 hover:bg-violet-100 dark:border-zinc-800 dark:bg-violet-950/40 dark:text-violet-200 dark:hover:bg-violet-900/50"
              title={`Block/unblock all of ${DAYS[d]}`}
            >
              {DAYS[d]}
            </div>
          ))}

          <div className="flex flex-col">
            {slots.map((s) => (
              <div
                key={s}
                data-keys={days.map((d) => `${d}-${s}`).join(",")}
                onPointerDown={onPaintStart}
                style={{ height: ROW_HEIGHT }}
                className={`cursor-pointer pr-2 text-right text-xs leading-none hover:bg-zinc-100 dark:hover:bg-zinc-900 ${slotBorder(s)} ${
                  s % 60 === 0 ? "pt-1 font-medium text-zinc-600 dark:text-zinc-300" : "pt-1 text-zinc-400 dark:text-zinc-500"
                }`}
                title={`Block/unblock ${formatTime(s)}–${formatTime(s + SLOT_MINUTES)} every day`}
              >
                {formatSlotLabel(s)}
              </div>
            ))}
          </div>

          {days.map((d) => (
            <div key={d} className="relative border-l border-zinc-200 dark:border-zinc-800">
              {slots.map((s) => {
                const key = `${d}-${s}`;
                return (
                  <div
                    key={s}
                    data-keys={key}
                    onPointerDown={onPaintStart}
                    style={{ height: ROW_HEIGHT }}
                    title={`${DAYS[d]} ${formatTime(s)}–${formatTime(s + SLOT_MINUTES)}`}
                    className={`cursor-pointer ${slotBorder(s)} ${
                      blockedSet.has(key) ? "blocked-cell" : "hover:bg-zinc-50 dark:hover:bg-zinc-900"
                    }`}
                  />
                );
              })}
              {classes.map((c, i) =>
                c.day !== d ? null : (
                  <div
                    key={i}
                    role="button"
                    tabIndex={0}
                    onClick={() => setEditing(i)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setEditing(i)}
                    title="Click to edit"
                    className={`group absolute inset-x-1 cursor-pointer overflow-hidden rounded-md border-l-4 py-1 pl-1.5 pr-6 text-xs leading-tight shadow-sm transition hover:brightness-125 ${classColor(c.name)} ${
                      editing === i ? "ring-2 ring-zinc-900 dark:ring-zinc-100" : ""
                    }`}
                    style={{
                      top: ((c.start - startMin) / SLOT_MINUTES) * ROW_HEIGHT + 1,
                      height: ((c.end - c.start) / SLOT_MINUTES) * ROW_HEIGHT - 2,
                    }}
                  >
                    <div className="truncate font-semibold">{c.name}</div>
                    <div className="truncate opacity-80">
                      {formatTime(c.start)}–{formatTime(c.end)}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteMeeting(i);
                      }}
                      aria-label={`Delete ${c.name} on ${DAYS[c.day]}`}
                      title="Delete this class"
                      className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded text-sm leading-none text-white/70 hover:bg-red-600 hover:text-white"
                    >
                      ×
                    </button>
                  </div>
                ),
              )}
            </div>
          ))}
        </div>
      </div>

      {courseNames.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Your classes</h2>
          <ul className="flex flex-wrap gap-2">
            {courseNames.map((name) => (
              <li key={name} className="flex items-center gap-2 rounded-full bg-violet-100 py-1 pl-3 pr-1 text-sm font-medium text-violet-800 dark:bg-violet-950 dark:text-violet-200">
                {name}
                <button
                  type="button"
                  onClick={() => removeClass(name)}
                  className="rounded-full px-2 text-zinc-500 hover:bg-zinc-300 hover:text-zinc-900 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                  aria-label={`Remove ${name}`}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// Run OCR in the browser. Returns every word with its position, plus the upscaled colour
// image (same coordinates) so the parser can measure class blocks.
async function readImage(file, onProgress) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(3, Math.max(1, 2000 / bitmap.width)); // OCR reads small text badly
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  ctx.putImageData(new ImageData(prepareForOcr(image), image.width, image.height), 0, 0);

  const { createWorker } = await import("tesseract.js");
  let pass = 0;
  const worker = await createWorker("eng", 1, {
    logger: (m) => m.status === "recognizing text" && onProgress((pass + m.progress) / 2),
  });
  try {
    // Sparse-text mode finds text scattered around a grid; a second pass in normal page mode
    // picks up words the first one missed.
    const words = [];
    for (const [i, mode] of ["11", "3"].entries()) {
      pass = i;
      await worker.setParameters({ tessedit_pageseg_mode: mode });
      const { data } = await worker.recognize(canvas, {}, { blocks: true });
      for (const w of (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)))) {
        if (w.confidence >= 40 && !words.some((o) => overlaps(o.bbox, w.bbox))) words.push(w);
      }
    }
    return { words, image };
  } finally {
    await worker.terminate();
  }
}

function overlaps(a, b) {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

// Same course name -> same colour, so a course's meetings are easy to spot across the week.
const CLASS_COLORS = [
  "border-sky-400 bg-blue-900 text-white",
  "border-emerald-400 bg-blue-900 text-white",
  "border-violet-400 bg-blue-900 text-white",
  "border-amber-400 bg-blue-900 text-white",
  "border-teal-400 bg-blue-900 text-white",
  "border-red-400 bg-blue-900 text-white",
  "border-indigo-400 bg-blue-900 text-white",
  "border-orange-400 bg-blue-900 text-white",
];

function classColor(name) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return CLASS_COLORS[Math.abs(hash) % CLASS_COLORS.length];
}

// Solid line under each full hour, dashed under each half hour.
function slotBorder(s) {
  return (s + SLOT_MINUTES) % 60 === 0
    ? "border-b border-zinc-200 dark:border-zinc-800"
    : "border-b border-dashed border-zinc-100 dark:border-zinc-900";
}

function formatSlotLabel(minutes) {
  const h = Math.floor(minutes / 60);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const m = String(minutes % 60).padStart(2, "0");
  return minutes % 60 === 0 ? `${h12}:${m} ${h >= 12 ? "pm" : "am"}` : `${h12}:${m}`;
}

// Minutes from midnight -> "HH:MM" for <input type="time">.
function toInputTime(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function Field({ name, label, placeholder, type = "text", defaultValue }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs">{label}</span>
      <input
        name={name}
        type={type}
        defaultValue={defaultValue}
        placeholder={placeholder}
        className="w-32 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-900 shadow-sm outline-none transition focus:border-violet-400 focus:ring-2 focus:ring-violet-200 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:ring-violet-900"
      />
    </label>
  );
}
