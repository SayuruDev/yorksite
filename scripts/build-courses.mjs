// Turns every course timetable page saved in course-pages/ (Ctrl+S in the browser) into
// public/courses.json, which the site loads on its own.
// Runs automatically before `npm run dev` and `npm run build`; run `npm run courses` by hand too.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeHtml, pageInfo, parseCoursePage, sessionName } from "../lib/courses.js";

const root = join(import.meta.dirname, "..");
const pagesDir = join(root, "course-pages");
const outFile = join(root, "public", "courses.json");

mkdirSync(pagesDir, { recursive: true });
const files = readdirSync(pagesDir).filter((f) => /\.html?$/i.test(f)).sort();

let sources = [];
let courses = [];
for (const name of files) {
  const html = decodeHtml(readFileSync(join(pagesDir, name)));
  const { id, session } = pageInfo(html, name);
  const parsed = parseCoursePage(html).map((c) => ({ ...c, session, source: id }));
  if (!parsed.length) {
    console.warn(`courses: no courses found in course-pages/${name} — is it a "Course Timetables by Faculty" page?`);
    continue;
  }
  // The same page saved twice: the later file (by name) wins.
  sources = [...sources.filter((s) => s.id !== id), { id, session, name, count: parsed.length }];
  courses = [...courses.filter((c) => c.source !== id), ...parsed];
  console.log(`courses: ${name} -> ${parsed.length} courses (${sessionName(session)})`);
}

mkdirSync(join(root, "public"), { recursive: true });
writeFileSync(outFile, JSON.stringify({ sources, courses }));
console.log(`courses: wrote public/courses.json with ${courses.length} courses from ${sources.length} page(s)`);

// Elective list from electives.yorku.dev (external/, not in git): which courses they list and
// whether each one's description has a prerequisite. Written to public/electives-list.json,
// also kept out of git, so their data stays on this computer.
const externalFile = join(root, "external", "electives-yorku-dev.json");
if (existsSync(externalFile)) {
  const external = JSON.parse(readFileSync(externalFile, "utf8"));
  const list = {};
  for (const c of external.courses) list[c.code] = { prereq: hasPrereq(c.description ?? "") };
  writeFileSync(join(root, "public", "electives-list.json"), JSON.stringify({ generatedAt: external.generatedAt, courses: list }));
  console.log(`courses: wrote public/electives-list.json with ${Object.keys(list).length} electives from electives.yorku.dev`);
}

function hasPrereq(description) {
  const m = description.match(/Pre-?requisites?\s*:\s*([^.]*)/i);
  return Boolean(m && !/^\s*none\b/i.test(m[1]));
}
