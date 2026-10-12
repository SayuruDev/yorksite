import Timetable from "@/app/components/Timetable";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-10 font-sans">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">My timetable</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Upload your schedule (screenshot, calendar file or CSV) to grey out your classes, then block any other times you don&apos;t want electives.
        </p>
      </header>
      <Timetable />
    </main>
  );
}
