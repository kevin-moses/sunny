import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { householdDevices } from "./access";
import { lastFetchOf } from "./displayFetches";
import { drawableText } from "./frameText";
import { SENIOR_SENTENCES } from "./mailTypes";
import type { LeavingEvent } from "./leaving";
import { householdOccurrences } from "./occurrences";
import type { Occurrence } from "./occurrences";
import { entriesInOrder } from "./profileReads";
import { activeSeniorNotes } from "./seniorNotes";
import type { SeniorNoteView } from "./seniorNotes";
import { localDate } from "./time";
import {
  activeNumbers,
  chooseNumbers,
  noteCandidates,
  orderNotes,
  phoneOnEntryOf,
  placeNumbers,
  plainOrder,
} from "./wall";
import type { DayPlan, NumberChoice, NumberEntry, Wall, WallCandidate, WallEntry } from "./wall";
import { MIN_JUDGED_NOTES, noteKey } from "./wallQuestions";

interface WallSources {
  today: string;
  entries: WallEntry[];
  notes: WallCandidate[];
  numbers: NumberEntry[];
  undrawable: string[];
  ranking: Doc<"wallRankings"> | null;
}

export interface JudgedWall extends WallSources {
  labels: string[];
}

export interface TodayItems {
  occurrences: Occurrence[];
  tasks: Doc<"tasks">[];
}

const WALL_NEWS: ReadonlySet<string> = new Set([
  SENIOR_SENTENCES.prescription_ready,
  SENIOR_SENTENCES.prescription_coming,
  SENIOR_SENTENCES.package_arrived,
  SENIOR_SENTENCES.package_coming,
]);

function wallEntry(row: Doc<"lifeProfileEntries">): WallEntry {
  return {
    id: row._id,
    category: row.category,
    name: row.name,
    details: row.details ?? null,
    ...phoneOnEntryOf(row),
    createdAt: row._creationTime,
  };
}

export async function rankingOf(
  ctx: QueryCtx,
  householdId: Id<"households">,
): Promise<Doc<"wallRankings"> | null> {
  return await ctx.db
    .query("wallRankings")
    .withIndex("by_household", (q) => q.eq("householdId", householdId))
    .unique();
}

function mailNotes(notes: SeniorNoteView[], timezone: string): WallCandidate[] {
  const news = notes.filter((note) => WALL_NEWS.has(note.text));
  return news
    .filter((note, i) => news.findIndex((other) => other.text === note.text) === i)
    .map((note) => ({
      id: note.id,
      line: note.text,
      full: note.text,
      shown: { show: "until", date: localDate(note.expiresAt - 1, timezone) },
      createdAt: note.receivedAt,
    }));
}

function visitWords(event: Pick<Doc<"events">, "title" | "label" | "visitorName">): string {
  return [event.title, event.label, event.visitorName].filter((t) => t !== undefined).join(" / ");
}

export function dayPlan(
  { occurrences, tasks }: TodayItems,
  leaving: Pick<LeavingEvent, "eventId"> | null,
  now: number,
): DayPlan {
  return {
    appointments: [
      ...occurrences.map(({ event }) => visitWords(event)),
      ...tasks
        .filter((task) => task.type === "appointment")
        .map((task) => `${task.title} / ${task.displayLabel}`),
    ],
    shownVisits: occurrences
      .filter(
        ({ event, startsAt }) =>
          event._id === leaving?.eventId || (event.leaveAt !== undefined && startsAt <= now),
      )
      .map(({ event }) => visitWords(event)),
  };
}

function dayLabels({ occurrences, tasks }: TodayItems): string[] {
  const labels = [
    ...occurrences.map(({ event }) => event.label ?? event.title),
    ...tasks.map((task) => task.displayLabel),
  ];
  return [...new Set(labels)].sort();
}

function drawnNote(note: WallCandidate): WallCandidate[] {
  const [line, full] = [drawableText(note.line), drawableText(note.full)];
  return line === null || full === null ? [] : [{ ...note, line, full }];
}

function drawnNumber(number: NumberEntry): NumberEntry[] {
  const name = drawableText(number.name);
  return name === null ? [] : [{ ...number, name }];
}

export function wallSources(
  rows: Doc<"lifeProfileEntries">[],
  seniorNotes: SeniorNoteView[],
  ranking: Doc<"wallRankings"> | null,
  { timezone, today }: { timezone: string; today: string },
): WallSources {
  const entries = rows.map(wallEntry);
  const wanted = {
    notes: [...noteCandidates(entries, today), ...mailNotes(seniorNotes, timezone)],
    numbers: activeNumbers(entries, today),
  };
  const notes = plainOrder(wanted.notes.flatMap(drawnNote));
  const numbers = wanted.numbers.flatMap(drawnNumber);
  const drawn = new Set<string>([...notes, ...numbers].map(({ id }) => id));
  const undrawable = [...wanted.notes, ...wanted.numbers]
    .map(({ id }): string => id)
    .filter((id) => !drawn.has(id));
  return { today, entries, notes, numbers, undrawable, ranking };
}

async function loadTodayItems(
  ctx: QueryCtx,
  { _id: householdId, timezone }: Doc<"households">,
  today: string,
): Promise<TodayItems> {
  const [occurrences, instances] = await Promise.all([
    householdOccurrences(ctx, householdId, timezone, today, today),
    ctx.db
      .query("taskInstances")
      .withIndex("by_household_date", (q) =>
        q.eq("householdId", householdId).eq("localDate", today),
      )
      .collect(),
  ]);
  const taskIds = [...new Set(instances.map((instance) => instance.taskId))];
  const tasks = await Promise.all(taskIds.map((id) => ctx.db.get(id)));
  return { occurrences, tasks: tasks.filter((task) => task !== null) };
}

export async function loadJudgedWall(
  ctx: QueryCtx,
  household: Doc<"households">,
  now: number,
): Promise<JudgedWall> {
  const { _id: householdId, timezone } = household;
  const today = localDate(now, timezone);
  const [rows, seniorNotes, ranking] = await Promise.all([
    entriesInOrder(ctx, householdId),
    activeSeniorNotes(ctx, householdId, now),
    rankingOf(ctx, householdId),
  ]);
  const sources = wallSources(rows, seniorNotes, ranking, { timezone, today });
  const labels =
    sources.notes.length < MIN_JUDGED_NOTES
      ? []
      : dayLabels(await loadTodayItems(ctx, household, today));
  return { ...sources, labels };
}

type NumberSources = Pick<WallSources, "numbers" | "ranking" | "today">;

export function numberChoice({ numbers, ranking, today }: NumberSources): NumberChoice {
  return chooseNumbers(numbers, ranking, today);
}

export function wallFrom(sources: WallSources, plan: DayPlan): Wall {
  const { entries, notes, ranking, today } = sources;
  const scores = new Map(
    ranking?.localDate === today ? ranking.scores.map((s) => [s.noteKey, s.score]) : [],
  );
  const ordered = orderNotes(notes, (note) => scores.get(noteKey(note)) ?? null, entries, plan);
  return {
    notes: ordered.map(({ id, line, full }) => ({ id, line, full })),
    ...placeNumbers(sources.numbers, numberChoice(sources)),
  };
}

function canFetch(device: Doc<"devices">): boolean {
  const neverHadAToken = device.lastSeenAt === undefined && device.tokenRevokedAt === undefined;
  return device.tokenHash !== undefined || neverHadAToken;
}

export interface PairedDisplay {
  device: Doc<"devices">;
  fetched: Doc<"displayFetches"> | null;
}

function isLikelier(a: PairedDisplay, b: PairedDisplay): boolean {
  if ((a.fetched === null) !== (b.fetched === null)) return a.fetched !== null;
  return (a.device.lastSeenAt ?? 0) > (b.device.lastSeenAt ?? 0);
}

export async function pairedDisplay(
  ctx: QueryCtx,
  householdId: Id<"households">,
): Promise<PairedDisplay | null> {
  const devices = await householdDevices(ctx, householdId);
  const displays = await Promise.all(
    devices
      .filter((device) => device.kind === "home_display" && canFetch(device))
      .map(async (device) => ({ device, fetched: await lastFetchOf(ctx, device._id) })),
  );
  return displays.reduce<PairedDisplay | null>(
    (best, display) => (best === null || isLikelier(display, best) ? display : best),
    null,
  );
}
