"use client";

import { useState } from "react";
import Timetable from "@/app/components/Timetable";
import Electives from "@/app/components/Electives";

export default function Planner() {
  const [busy, setBusy] = useState(null);
  return (
    <>
      <Step number={1} title="Your timetable" hint="Upload a screenshot, calendar file or CSV, then drag over times you want to keep free.">
        <Timetable onChange={setBusy} />
      </Step>
      <Step number={2} title="Electives that fit" hint="Pick a subject or requirement to see courses that don't clash with your week.">
        <Electives busy={busy} />
      </Step>
    </>
  );
}

function Step({ number, title, hint, children }) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className="btn-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-bold">{number}</span>
        <div>
          <h2 className="text-xl font-bold tracking-tight">{title}</h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}
