"use client";

import { useState } from "react";
import Timetable from "@/app/components/Timetable";
import Electives from "@/app/components/Electives";

export default function Planner() {
  const [busy, setBusy] = useState(null);
  return (
    <>
      <Timetable onChange={setBusy} />
      <Electives busy={busy} />
    </>
  );
}
