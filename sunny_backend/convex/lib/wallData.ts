import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { loadHousehold } from "./access";
import { SENIOR_SENTENCES } from "./mailTypes";
import { loadLeavingEvent } from "./leaving";
import { householdOccurrences } from "./occurrences";
import { entriesInOrder } from "./profileReads";
import { activeSeniorNotes } from "./seniorNotes";
import { localDate } from "./time";
import {
  activeNumbers,
  chooseNumbers,
  noteCandidates,
  orderNotes,
  placeNumbers,
  plainOrder,
} from "./wall";
import type { DayPlan, NumberChoice, Wall, WallCandidate, WallEntry } from "./wall";
import { noteKey } from "./wallQuestions";

export interface WallSources {
  today: string;
  entries: WallEntry[];
  notes: WallCandidate[];
  plan: DayPlan;
  ranking: Doc<"wallRankings"> | null;
}

const WALL_NEWS: ReadonlySet<string> = new Set([
  SENIOR_SENTENCES.prescription_ready,
  SENIOR_SENTENCES.prescription_coming,
  SENIOR_SENTENCES.package_arrived,
  SENIOR_SENTENCES.package_coming,
]);

export function wallEntry(row: Doc<"lifeProfileEntries">): WallEntry {
  return {
    id: row._id,
    category: row.category,
    name: row.name,
    details: row.details ?? null,
    phone: row.phone ?? null,
    wall: row.wall ?? null,
    nowPin: row.nowPin ?? null,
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

async function mailNotes(
  ctx: QueryCtx,
  household: Doc<"households">,
  now: number,
): Promise<WallCandidate[]> {
  const news = (await activeSeniorNotes(ctx, household._id, now)).filter((note) =>
    WALL_NEWS.has(note.text),
  );
  return news
    .filter((note, i) => news.findIndex((other) => other.text === note.text) === i)
    .map((note) => ({
      id: note.id,
      line: note.text,
      full: note.text,
      shown: { show: "until", date: localDate(note.expiresAt - 1, household.timezone) },
      createdAt: note.receivedAt,
    }));
}

function distinct(texts: string[]): string[] {
  return [...new Set(texts)].sort();
}

function visitWords(event: Pick<Doc<"events">, "title" | "label" | "visitorName">): string {
  return [event.title, event.label, event.visitorName].filter((t) => t !== undefined).join(" / ");
}

async function dayPlan(
  ctx: QueryCtx,
  household: Doc<"households">,
  today: string,
  now: number,
): Promise<DayPlan> {
  const [occurrences, leaving, instances] = await Promise.all([
    householdOccurrences(ctx, household._id, household.timezone, today, today),
    loadLeavingEvent(ctx, household, now),
    ctx.db
      .query("taskInstances")
      .withIndex("by_household_date", (q) =>
        q.eq("householdId", household._id).eq("localDate", today),
      )
      .collect(),
  ]);
  const taskIds = [...new Set(instances.map((instance) => instance.taskId))];
  const tasks = (await Promise.all(taskIds.map((id) => ctx.db.get(id)))).filter((t) => t !== null);
  const events = occurrences.map(({ event }) => event);
  return {
    labels: distinct([
      ...events.map((event) => event.label ?? event.title),
      ...tasks.map((task) => task.displayLabel),
    ]),
    appointments: [
      ...events.map(visitWords),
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

export async function loadWallSources(
  ctx: QueryCtx,
  household: Doc<"households">,
  now: number,
): Promise<WallSources> {
  const today = localDate(now, household.timezone);
  const [rows, news, ranking] = await Promise.all([
    entriesInOrder(ctx, household._id),
    mailNotes(ctx, household, now),
    rankingOf(ctx, household._id),
  ]);
  const entries = rows.map(wallEntry);
  const notes = plainOrder([...noteCandidates(entries, today), ...news]);
  const plan =
    notes.length > 1
      ? await dayPlan(ctx, household, today, now)
      : { labels: [], appointments: [], shownVisits: [] };
  return { today, entries, notes, plan, ranking };
}

export function numberChoice({ entries, ranking, today }: WallSources): NumberChoice {
  return chooseNumbers(activeNumbers(entries, today), ranking, today);
}

export function wallFrom(sources: WallSources): Wall {
  const { entries, notes, plan, ranking, today } = sources;
  const scores = new Map(
    ranking?.localDate === today ? ranking.scores.map((s) => [s.noteKey, s.score]) : [],
  );
  const ordered = orderNotes(notes, (note) => scores.get(noteKey(note)) ?? null, entries, plan);
  return {
    notes: ordered.map(({ id, line, full }) => ({ id, line, full })),
    ...placeNumbers(activeNumbers(entries, today), numberChoice(sources)),
  };
}

export async function loadWall(
  ctx: QueryCtx,
  householdId: Id<"households">,
  now: number,
): Promise<Wall> {
  return wallFrom(await loadWallSources(ctx, await loadHousehold(ctx, householdId), now));
}

function canFetch(device: Doc<"devices">): boolean {
  const neverHadAToken = device.lastSeenAt === undefined && device.tokenRevokedAt === undefined;
  return device.tokenHash !== undefined || neverHadAToken;
}

export async function pairedDisplay(
  ctx: QueryCtx,
  householdId: Id<"households">,
): Promise<Doc<"devices"> | null> {
  const devices = await ctx.db
    .query("devices")
    .withIndex("by_household", (q) => q.eq("householdId", householdId))
    .collect();
  return devices
    .filter((device) => device.kind === "home_display" && canFetch(device))
    .reduce<Doc<"devices"> | null>(
      (latest, device) =>
        latest === null || (device.lastSeenAt ?? 0) > (latest.lastSeenAt ?? 0) ? device : latest,
      null,
    );
}
