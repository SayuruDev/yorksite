// Turns every course timetable page saved in course-pages/ (Ctrl+S in the browser) into
// public/courses.json, which the site loads on its own.
// Runs automatically before `npm run dev` and `npm run build`; run `npm run courses` by hand too.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
