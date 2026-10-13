// Degree requirements an elective can count toward, used by the "Counts toward" filter.
// Each requirement has `matches(course)`; course codes are "FAC/DEPT NUMBER" (credits ignored).

// BSc non-science requirement (Faculty of Science / Lassonde): any course in these areas offered
// by Glendon or LA&PS, plus the specific courses listed below. The York page's footnoted (*, **, ***)
// restrictions on some areas aren't applied here.
const NON_SCIENCE_AREAS = ["ANTH", "CLST", "EN", "FR", "GWST", "HIST", "HUMA", "MODR", "PHIL", "POLS", "SOSC", "SOCI"];
const NOT_CROSS_LISTED_WITH_STS = ["HUMA", "SOSC"];
const NON_SCIENCE_COURSES = [
  "AP/ARB 2700",
  "AP/CH 2200",
  "AP/CLTR 1953",
  "AP/ECON 1000", "AP/ECON 1010", "AP/ECON 1900",
  "AP/ESL 1000", "AP/ESL 1010", "AP/ESL 1450",
  "AP/FR 2200",
  "AP/GEOG 1000", "EU/GEOG 1000", "AP/GEOG 1410", "AP/GEOG 2060",
  "AP/HND 2700",
  "AP/IT 2751",
  "AP/JP 2700",
  "AP/LING 1000", "AP/LING 2400", "AP/LING 2410", "AP/LING 2430", "AP/LING 2450",
  "AP/MODR 1730", "AP/MODR 1760", "AP/MODR 1770",
  // Environmental Studies is now Environmental and Urban Change (EU); keep the old ES codes too.
  "ES/ENVS 1000", "ES/ENVS 2100", "ES/ENVS 2150", "EU/ENVS 1000", "EU/ENVS 2100", "EU/ENVS 2150",
  "EU/ENVS 1010", "EU/ENVS 1011",
  "FA/DANC 1340", "FA/DANC 2340",
  "FA/FACS 1900",
  // Film courses are also listed under Cinema & Media Arts (CMA).
  "FA/FILM 1401", "FA/FILM 1410", "FA/FILM 1701", "FA/FILM 2401", "FA/CMA 1401", "FA/CMA 1701", "FA/CMA 2401",
  "FA/MUSI 1500", "FA/MUSI 1510", "FA/MUSI 1520", "FA/MUSI 1530", "FA/MUSI 1540", "FA/MUSI 1550", "FA/MUSI 2520",
  "FA/THEA 1500",
  "FA/VISA 1110", "FA/VISA 2110", "FA/VISA 2540", "FA/VISA 2550", "FA/VISA 2620",
  "FA/ARTH 2110", "FA/ARTH 2620",
];

const nonScienceCourses = new Set(NON_SCIENCE_COURSES);

// Every "FAC/DEPT" a course is listed under: its own plus any cross-listings.
function listings(course) {
  const all = new Set([`${course.fac}/${course.dept}`]);
  for (const section of course.sections) for (const meet of section.meets) for (const l of meet.crossList ?? []) all.add(l);
  return [...all];
}

function isNonScience(course) {
  const listed = listings(course);
  if (listed.some((l) => nonScienceCourses.has(`${l} ${course.number}`))) return true;
  const crossListedWithSts = listed.some((l) => l.endsWith("/STS"));
  return listed.some((l) => {
    const [fac, dept] = l.split("/");
    if (fac !== "AP" && fac !== "GL") return false;
    if (!NON_SCIENCE_AREAS.includes(dept)) return false;
    return !(NOT_CROSS_LISTED_WITH_STS.includes(dept) && crossListedWithSts);
  });
}

export const REQUIREMENTS = [
  { id: "bsc-non-science", label: "BSc non-science", short: "Non-science", matches: isNonScience },
];
