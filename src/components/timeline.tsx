"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarOff, Flag } from "lucide-react";

export type TimelineItem = {
  id: string;
  href: string;
  title: string;
  /** Második sor a név alatt (felelős vagy projekt). */
  subtitle?: string;
  /** Csoportcím (pl. a projekt neve); az azonos csoportúak egymás alá kerülnek. */
  group?: string;
  status: "teendo" | "folyamatban" | "ellenorzes" | "kesz";
  priority: "alacsony" | "normal" | "magas" | "surgos";
  /** A feladat felvételének napja (ÉÉÉÉ-HH-NN, budapesti idő szerint). */
  start: string;
  /** Határidő (ÉÉÉÉ-HH-NN); ha nincs, a sáv nyitott végű. */
  dueDate?: string;
};

const DAY = 86_400_000;
const WIDTH = 34;
const ROW = 52;
const toTime = (key: string) => Date.parse(`${key}T12:00:00Z`);
const toKey = (time: number) => new Date(time).toISOString().slice(0, 10);
const diff = (from: string, to: string) => Math.round((toTime(to) - toTime(from)) / DAY);

const MONTH = new Intl.DateTimeFormat("hu-HU", { timeZone: "UTC", year: "numeric", month: "long" });
const WEEKDAY = new Intl.DateTimeFormat("hu-HU", { timeZone: "UTC", weekday: "narrow" });
const FULL = new Intl.DateTimeFormat("hu-HU", { timeZone: "UTC", month: "long", day: "numeric", weekday: "long" });

const STATUS: Record<TimelineItem["status"], { label: string; bar: string; dot: string }> = {
  teendo: { label: "Teendő", bar: "from-white/25 to-white/12 text-white", dot: "bg-white/40" },
  folyamatban: { label: "Folyamatban", bar: "from-azure/70 to-azure/35 text-ink-950", dot: "bg-azure" },
  ellenorzes: { label: "Ellenőrzésre vár", bar: "from-amber-300/80 to-amber-300/45 text-ink-950", dot: "bg-amber-300" },
  kesz: { label: "Kész", bar: "from-volt/55 to-volt/25 text-ink-950", dot: "bg-volt" },
};

/**
 * Idővonal (Gantt-nézet): minden feladat egy sáv a felvételétől a határidejéig, napokra bontott skálán. A mai nap
 * kiemelt oszlop, a hétvégék árnyékoltak; a késő feladat piros, a határidő nélküli nyitott végű (szaggatott).
 */
export function Timeline({ items, today: now, emptyText = "Nincs megjeleníthető feladat." }: { items: TimelineItem[]; /** A mai nap (ÉÉÉÉ-HH-NN, budapesti idő szerint) – a szerver adja, hogy a megjelenítés egyezzen. */ today: string; emptyText?: string }) {
  const scroller = useRef<HTMLDivElement>(null);

  const sorted = [...items].sort(
    (a, b) => (a.group ?? "").localeCompare(b.group ?? "", "hu") || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.start.localeCompare(b.start),
  );
  // A skála: a legkorábbi kezdettől (legfeljebb 3 héttel a mai nap előttről) a legkésőbbi határidőig, kis ráhagyással.
  const earliest = sorted.reduce((min, item) => (item.start < min ? item.start : min), now);
  const latest = sorted.reduce((max, item) => (item.dueDate && item.dueDate > max ? item.dueDate : max), now);
  const from = toKey(Math.max(toTime(earliest), toTime(now) - 21 * DAY) - 2 * DAY);
  const to = toKey(Math.min(Math.max(toTime(latest), toTime(now) + 14 * DAY), toTime(now) + 180 * DAY) + 3 * DAY);
  const days = Array.from({ length: diff(from, to) + 1 }, (_, index) => toKey(toTime(from) + index * DAY));
  const todayIndex = diff(from, now);

  // Megnyitáskor a mai nap kerül a látható rész elejére.
  useEffect(() => {
    const node = scroller.current;
    if (node) node.scrollLeft = Math.max(0, (todayIndex - 3) * WIDTH);
  }, [todayIndex]);

  if (!sorted.length) {
    return <p className="rounded-3xl border border-dashed border-white/12 px-6 py-12 text-center text-sm text-white/50">{emptyText}</p>;
  }

  const months: { label: string; span: number }[] = [];
  for (const day of days) {
    const label = MONTH.format(new Date(toTime(day)));
    if (months.at(-1)?.label === label) months.at(-1)!.span += 1;
    else months.push({ label, span: 1 });
  }

  const rows: ({ type: "group"; label: string } | { type: "item"; item: TimelineItem })[] = [];
  let lastGroup: string | undefined;
  for (const item of sorted) {
    if (item.group && item.group !== lastGroup) rows.push({ type: "group", label: item.group });
    lastGroup = item.group;
    rows.push({ type: "item", item });
  }

  return (
    <section className="pg-panel overflow-hidden rounded-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 px-5 py-3.5">
        <p className="font-display font-semibold">
          Idővonal <span className="text-sm font-normal text-white/45">· {sorted.length} feladat</span>
        </p>
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/55">
          {(Object.keys(STATUS) as TimelineItem["status"][])
            .filter((key) => sorted.some((item) => item.status === key))
            .map((key) => (
              <li key={key} className="flex items-center gap-1.5">
                <span className={`size-2.5 rounded-sm ${STATUS[key].dot}`} /> {STATUS[key].label}
              </li>
            ))}
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-red-400" /> Késik
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-5 rounded-sm border border-dashed border-white/50" /> Nincs határidő
          </li>
        </ul>
      </div>

      <div className="grid grid-cols-[minmax(9rem,15rem)_minmax(0,1fr)]">
        {/* Bal oszlop: a feladatok neve (rögzítve marad vízszintes görgetéskor) */}
        <div className="border-r border-white/8 bg-ink-950/30">
          <div className="h-[3.75rem] border-b border-white/8" />
          {rows.map((row, index) =>
            row.type === "group" ? (
              <p key={`g${index}`} className="flex h-8 items-center truncate border-b border-white/6 bg-white/4 px-4 text-[0.68rem] font-semibold tracking-wide text-volt/85 uppercase">
                {row.label}
              </p>
            ) : (
              <Link key={row.item.id} href={row.item.href} className="group flex flex-col justify-center border-b border-white/6 px-4 transition hover:bg-white/4" style={{ height: ROW }}>
                <span className="truncate text-sm font-medium group-hover:text-volt-bright" title={row.item.title}>
                  {row.item.title}
                </span>
                {row.item.subtitle && <span className="truncate text-xs text-white/40">{row.item.subtitle}</span>}
              </Link>
            ),
          )}
        </div>

        {/* Jobb oldal: a napokra bontott skála a sávokkal */}
        <div ref={scroller} className="overflow-x-auto [scrollbar-width:thin]" tabIndex={0} aria-label="Időskála, vízszintesen görgethető">
          <div className="relative" style={{ width: days.length * WIDTH }}>
            <div className="sticky top-0 z-10 border-b border-white/8 bg-ink-900/60">
              <div className="flex h-7">
                {months.map((month, index) => (
                  <div key={`${month.label}${index}`} className="border-r border-white/8 pt-1.5 text-[0.68rem] font-semibold tracking-wide whitespace-nowrap text-white/55 uppercase" style={{ width: month.span * WIDTH }}>
                    {/* A hónap neve görgetéskor is a látható rész bal szélén marad. */}
                    {month.span >= 3 && <span className="sticky left-2 px-2">{month.label}</span>}
                  </div>
                ))}
              </div>
              <div className="flex h-8">
                {days.map((day, index) => {
                  const date = new Date(toTime(day));
                  const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
                  return (
                    <div
                      key={day}
                      title={FULL.format(date)}
                      className={`flex flex-col items-center justify-center text-[0.6rem] leading-none ${index === todayIndex ? "rounded-t-md bg-volt font-bold text-ink-950" : weekend ? "text-white/30" : "text-white/55"}`}
                      style={{ width: WIDTH }}
                    >
                      <span>{WEEKDAY.format(date)}</span>
                      <span className="mt-0.5 text-[0.72rem] font-semibold tabular-nums">{date.getUTCDate()}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Háttér: hétvégék és a mai nap oszlopa */}
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-[3.75rem] bottom-0 flex">
              {days.map((day, index) => {
                const weekday = new Date(toTime(day)).getUTCDay();
                return <div key={day} className={`border-r border-white/[0.04] ${index === todayIndex ? "bg-volt/10" : weekday === 0 || weekday === 6 ? "bg-white/[0.025]" : ""}`} style={{ width: WIDTH }} />;
              })}
            </div>
            <div aria-hidden className="pointer-events-none absolute top-[3.75rem] bottom-0 w-px bg-volt/70" style={{ left: todayIndex * WIDTH + WIDTH / 2 }} />

            {rows.map((row, index) => {
              if (row.type === "group") return <div key={`g${index}`} className="h-8 border-b border-white/6 bg-white/4" />;
              const { item } = row;
              const late = Boolean(item.dueDate && item.dueDate < now && item.status !== "kesz");
              const open = !item.dueDate;
              const startIndex = Math.max(0, diff(from, item.start));
              // Határidő nélkül a sáv a mai napig tart (nyitott végű); a határidő a skála végén túl is lehet.
              const endIndex = Math.min(days.length - 1, Math.max(startIndex, diff(from, item.dueDate ?? (item.start > now ? item.start : now))));
              const left = Math.min(startIndex, endIndex) * WIDTH + 3;
              const width = Math.max(WIDTH - 6, (endIndex - Math.min(startIndex, endIndex) + 1) * WIDTH - 6);
              const daysLeft = item.dueDate ? diff(now, item.dueDate) : null;
              const note = open ? "nincs határidő" : late ? `${-daysLeft!} napja lejárt` : daysLeft === 0 ? "ma esedékes" : item.status === "kesz" ? "kész" : `${daysLeft} nap van hátra`;
              return (
                <div key={item.id} className="relative border-b border-white/6" style={{ height: ROW }}>
                  <Link
                    href={item.href}
                    title={`${item.title} – ${STATUS[item.status].label}, ${note}`}
                    className={`absolute top-1/2 flex h-8 -translate-y-1/2 items-center gap-1.5 overflow-hidden rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap shadow-lg shadow-black/30 ring-1 transition ring-inset hover:brightness-110 ${
                      late
                        ? "bg-linear-to-r from-red-500/85 to-red-400/60 text-white ring-red-300/40"
                        : open
                          ? "border border-dashed border-white/45 bg-white/6 text-white/80 ring-transparent"
                          : `bg-linear-to-r ${STATUS[item.status].bar} ring-white/15`
                    }`}
                    style={{ left, width }}
                  >
                    {late ? <AlertTriangle size={13} aria-hidden className="shrink-0" /> : open ? <CalendarOff size={13} aria-hidden className="shrink-0" /> : item.priority === "surgos" || item.priority === "magas" ? <Flag size={12} aria-hidden className="shrink-0" /> : null}
                    <span className="truncate">{width > 130 ? `${item.title} · ${note}` : width > 70 ? note : ""}</span>
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
