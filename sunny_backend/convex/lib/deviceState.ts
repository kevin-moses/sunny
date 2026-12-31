import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { ANYTIME, compareDayOrder, isAnytimeInstance } from "./anytime";
import { comingUp } from "./comingUp";
import type { AheadEvent, ComingUpVisit } from "./comingUp";
import { isDoneState } from "./confirmRule";
import { canonicalJson, fnv1a64 } from "./contentHash";
import { clockTime, cueSpeech, fullDate, relativeDayName, taskIcon } from "./deviceWording";
import type { DeviceIcon } from "./deviceWording";
import { isDue } from "./dueTask";
import { escalationSteps, isOpenState, isSnoozed, upcomingPromptTimes } from "./escalation";
import type { EscalationStep, PromptTiming } from "./escalation";
import { leavingCard, leavingEvent } from "./leaving";
import type { LeavingCard, LeavingEvent } from "./leaving";
import { AHEAD_DAYS, expandOccurrences, householdWeek, occurrenceJson } from "./occurrences";
import type { Occurrence, OccurrenceJson } from "./occurrences";
import {
  DAY_MS,
  MINUTE_MS,
  addDays,
  dateLabel,
  localDate,
  localTime,
  offsetAt,
  partOfDay,
  weekdayName,
} from "./time";
import { activeSeniorNotes } from "./seniorNotes";
import type { SeniorNoteView } from "./seniorNotes";
import { entriesInOrder } from "./profileReads";
import { stepIndex } from "./taskSteps";
import type { TaskStep } from "./taskSteps";
import { instanceDayTask, todayInstances } from "./today";
import type { DayTask, TodayEntry } from "./today";
import type { CarouselPage } from "./validators";
import { isBareWall } from "./wall";
import type { Wall } from "./wall";
import { dayPlan, rankingOf, wallFrom, wallSources } from "./wallData";
import type { TodayItems } from "./wallData";

export const MAX_TODAY_ROWS = 7;

export const CUE_HORIZON_MS = DAY_MS;

export interface DeviceTuning {
  checkAfterMs: { powered: number; battery: number };
  carousel: { pages: CarouselPage[]; intervalMs: number };
}

const ROWS_WORTH_A_PAGE = 2;

function carouselPages(wall: Wall, visits: ComingUpVisit[], rows: TodayRow[]): CarouselPage[] {
  const bare = isBareWall(wall);
  const worthShowing = {
    today: rows.length >= ROWS_WORTH_A_PAGE,
    know: !bare,
    ahead: !bare && visits.length > 0,
  };
  const others = (["today", "know", "ahead"] as const).filter((page) => worthShowing[page]);
  return others.length === 0 ? ["now"] : others.flatMap((page) => ["now", page] as const);
}

function deviceTuning(pages: CarouselPage[]): DeviceTuning {
  return {
    checkAfterMs: { powered: 20_000, battery: 120_000 },
    carousel: { pages, intervalMs: 45_000 },
  };
}

export type DayEvent = LeavingEvent & Pick<OccurrenceJson, "visitorName" | "endsAt">;

export const EVENT_DEFAULT_MS = 60 * MINUTE_MS;

export type ItemType = TodayEntry["type"] | "event";

export type CueEntry = Pick<
  DayTask,
  | "instanceId"
  | "localDate"
  | "type"
  | "displayLabel"
  | "spokenPrompt"
  | "step"
  | "scheduledTime"
  | "state"
  | "seniorPrompts"
  | "snoozedUntil"
>;

export interface CueInput {
  entry: CueEntry;
  timing: PromptTiming;
  steps: readonly EscalationStep[];
}

export interface DeviceStateInput {
  seniorPreferredName: string;
  timezone: string;
  tasks: DayTask[];
  eventsToday: DayEvent[];
  upcoming: DayEvent[];
  ahead: AheadEvent[];
  leaving: DayEvent | null;
  cueInputs: CueInput[];
  notes: SeniorNoteView[];
  wall: Wall;
}

export interface NowTask {
  instanceId: Id<"taskInstances">;
  type: TodayEntry["type"];
  label: string;
  time: string;
  icon: DeviceIcon;
  pillDescription: string | null;
  overdue: boolean;
  early: boolean;
  steps: string[] | null;
  step: TaskStep | null;
}

export interface NowCard {
  kind: "task" | "clear";
  task: NowTask | null;
  allDone: boolean;
}

export interface DoneTarget {
  instanceId: Id<"taskInstances">;
  early: boolean;
  step: number;
}

export interface NextItem {
  title: string;
  when: string;
  day: string | null;
  clock: string;
  icon: DeviceIcon;
  initial: string | null;
  type: ItemType;
}

export interface TodayRow {
  key: string;
  time: string;
  label: string;
  type: ItemType;
  mark: "done" | "now" | "missed" | "past" | "none";
}

export interface Cue {
  instanceId: Id<"taskInstances">;
  localDate: string;
  speech: string;
  cueableNow: boolean;
  seniorPrompts: number;
  snoozed: boolean;
  snoozedUntil: number | null;
  promptTimes: number[];
}

export interface DeviceState {
  version: string;
  displayVersion: string;
  generatedAt: number;
  seniorPreferredName: string;
  timezone: string;
  utcOffsetMinutes: number;
  localDate: string;
  header: string;
  dateLabel: string;
  fullDate: string;
  now: NowCard;
  leaving: LeavingCard | null;
  done: DoneTarget | null;
  nextUp: NextItem | null;
  nextUpAfterDue: NextItem | null;
  rows: TodayRow[];
  rowsHidden: number;
  comingUp: ComingUpVisit[];
  cues: Cue[];
  notes: SeniorNoteView[];
  wall: Wall;
  tuning: DeviceTuning;
}

export type AgendaItem<T extends DayTask = DayTask> =
  | { kind: "task"; id: string; time: string; task: T }
  | { kind: "event"; id: string; time: string; event: DayEvent };

function isMissed(task: Pick<DayTask, "state">): boolean {
  return task.state === "missed";
}

function taskMark(task: DayTask, nowTaskId: string | null): TodayRow["mark"] {
  if (task.instanceId === nowTaskId) return "now";
  if (isDoneState(task.state)) return "done";
  return isMissed(task) ? "missed" : "none";
}

export function doneTarget<T extends DayTask>(tasks: T[]): T | null {
  const due = tasks.find(isDue);
  if (due !== undefined) return due;
  return (
    tasks.find((t) => t.state === "upcoming" && t.confirmable && !isAnytimeInstance(t)) ?? null
  );
}

export function frameDoneTarget(state: Pick<DeviceState, "done">): DoneTarget | null {
  return state.done !== null && !state.done.early ? state.done : null;
}

export function buildAgenda<T extends DayTask>(tasks: T[], events: DayEvent[]): AgendaItem<T>[] {
  const items: AgendaItem<T>[] = [
    ...tasks.map((task): AgendaItem<T> => ({
      kind: "task",
      id: `task-${task.instanceId}`,
      time: task.scheduledTime,
      task,
    })),
    ...events.map((event): AgendaItem<T> => ({
      kind: "event",
      id: `event-${event.eventId}-${event.localDate}`,
      time: event.startTime,
      event,
    })),
  ];
  return items.sort((a, b) => {
    const byAnytime = Number(a.time === ANYTIME) - Number(b.time === ANYTIME);
    if (byAnytime !== 0) return byAnytime;
    return a.time < b.time ? -1 : a.time > b.time ? 1 : 0;
  });
}

export function nowCard(
  tasks: DayTask[],
  target: DayTask | null,
  events: DayEvent[],
  time: string,
): NowCard {
  if (target !== null) {
    return {
      kind: "task",
      task: {
        instanceId: target.instanceId,
        type: target.type,
        label: target.displayLabel,
        time: clockTime(target.scheduledTime),
        icon: taskIcon(target.type),
        pillDescription: target.pillDescription,
        overdue: target.state === "escalated" || target.carriedOver,
        early: target.state === "upcoming",
        steps: target.step === null ? null : [...target.checklistItems],
        step: target.step,
      },
      allDone: false,
    };
  }
  const openTask = tasks.some((t) => isOpenState(t.state));
  const laterEvent = events.some((e) => e.startTime > time);
  const anyMissed = tasks.some(isMissed);
  return { kind: "clear", task: null, allDone: !openTask && !laterEvent && !anyMissed };
}

function whenOf(day: string | null, clock: string): Pick<NextItem, "when" | "day" | "clock"> {
  return { when: day === null ? clock : `${day}, ${clock}`, day, clock };
}

function eventNext(event: DayEvent, day: string | null): NextItem {
  const visitor = event.visitorName?.trim() ?? "";
  return {
    title: event.label,
    ...whenOf(day, clockTime(event.startTime)),
    icon: "calendar",
    initial: visitor === "" ? null : Array.from(visitor)[0]!.toUpperCase(),
    type: "event",
  };
}

export function isPastEvent(event: Pick<DayEvent, "startsAt" | "endsAt">, now: number): boolean {
  return now >= (event.endsAt ?? event.startsAt + EVENT_DEFAULT_MS);
}

type NextPick<T extends DayTask = DayTask> =
  | { kind: "task"; task: T }
  | { kind: "event"; event: DayEvent }
  | { kind: "laterEvent"; event: DayEvent };

export function pickNext<T extends DayTask>(
  agenda: AgendaItem<T>[],
  upcoming: DayEvent[],
  today: string,
  time: string,
  nowTaskId: string | null,
): NextPick<T> | null {
  for (const item of agenda) {
    if (item.kind === "event") {
      if (item.event.startTime > time) return { kind: "event", event: item.event };
      continue;
    }
    const { task } = item;
    if (isOpenState(task.state) && !isAnytimeInstance(task) && task.instanceId !== nowTaskId) {
      return { kind: "task", task };
    }
  }
  const later = upcoming.find((e) => e.localDate > today);
  return later === undefined ? null : { kind: "laterEvent", event: later };
}

export function nextItem(
  agenda: AgendaItem[],
  upcoming: DayEvent[],
  today: string,
  time: string,
  nowTaskId: string | null,
): NextItem | null {
  const pick = pickNext(agenda, upcoming, today, time, nowTaskId);
  if (pick === null) return null;
  switch (pick.kind) {
    case "task":
      return {
        title: pick.task.displayLabel,
        ...whenOf(null, clockTime(pick.task.scheduledTime)),
        icon: taskIcon(pick.task.type),
        initial: null,
        type: pick.task.type,
      };
    case "event":
      return eventNext(pick.event, null);
    case "laterEvent":
      return eventNext(pick.event, relativeDayName(pick.event.localDate, today));
  }
}

export function todayRows(
  agenda: AgendaItem[],
  nowTaskId: string | null,
  maxRows: number = MAX_TODAY_ROWS,
  now: number | null = null,
): { rows: TodayRow[]; hidden: number } {
  const all = agenda.map((item): TodayRow => {
    if (item.kind === "event") {
      return {
        key: item.id,
        time: clockTime(item.event.startTime),
        label: item.event.label,
        type: "event",
        mark: now !== null && isPastEvent(item.event, now) ? "past" : "none",
      };
    }
    const { task } = item;
    return {
      key: item.id,
      time: clockTime(task.scheduledTime),
      label: task.displayLabel,
      type: task.type,
      mark: taskMark(task, nowTaskId),
    };
  });
  let excess = all.length - maxRows;
  const rows = all.filter((row) => {
    if (excess <= 0 || row.mark !== "done") return true;
    excess -= 1;
    return false;
  });
  if (rows.length <= maxRows) return { rows, hidden: 0 };
  const shown = Math.max(maxRows - 1, 0);
  return { rows: rows.slice(0, shown), hidden: rows.length - shown };
}

function cueList(inputs: CueInput[], now: number): Cue[] {
  const cues: Cue[] = [];
  for (const { entry, timing, steps } of inputs) {
    if (isAnytimeInstance(entry)) continue;
    const promptTimes = upcomingPromptTimes(timing, steps, now, now + CUE_HORIZON_MS);
    if (!isDue(entry) && promptTimes.length === 0) continue;
    const snoozed = isSnoozed(entry.snoozedUntil, now);
    cues.push({
      instanceId: entry.instanceId,
      localDate: entry.localDate,
      speech: cueSpeech(entry),
      cueableNow: isDue(entry) && !snoozed,
      seniorPrompts: entry.seniorPrompts,
      snoozed,
      snoozedUntil: entry.snoozedUntil,
      promptTimes,
    });
  }
  return cues;
}

function utcOffsetMinutes(now: number, timezone: string): number {
  return Math.round(offsetAt(now, timezone) / MINUTE_MS);
}

function withoutEvent(events: DayEvent[], left: DayEvent | null): DayEvent[] {
  return events.filter((e) => e !== left);
}

export function buildDeviceState(input: DeviceStateInput, now: number): DeviceState {
  const { timezone } = input;
  const today = localDate(now, timezone);
  const time = localTime(now, timezone);
  const target = doneTarget(input.tasks);
  const nowTaskId = target?.instanceId ?? null;
  const agenda = buildAgenda(input.tasks, input.eventsToday);
  const { rows, hidden } = todayRows(agenda, nowTaskId, MAX_TODAY_ROWS, now);
  const dueTaskId = target !== null && isDue(target) ? target.instanceId : null;
  const label = dateLabel(today);
  const { eventsToday, upcoming, leaving } = input;
  const afterLeaving = buildAgenda(input.tasks, withoutEvent(eventsToday, leaving));
  const visits = comingUp(input.ahead, today);
  const content = {
    seniorPreferredName: input.seniorPreferredName,
    timezone,
    utcOffsetMinutes: utcOffsetMinutes(now, timezone),
    localDate: today,
    header: `${weekdayName(today)} ${partOfDay(time)}`,
    dateLabel: label,
    fullDate: fullDate(label, today),
    now: nowCard(input.tasks, target, input.eventsToday, time),
    leaving: leavingCard(leaving),
    done:
      target === null
        ? null
        : {
            instanceId: target.instanceId,
            early: target.state === "upcoming",
            step: stepIndex(target.step),
          },
    nextUp: nextItem(agenda, input.upcoming, today, time, nowTaskId),
    nextUpAfterDue: nextItem(afterLeaving, withoutEvent(upcoming, leaving), today, time, dueTaskId),
    rows,
    rowsHidden: hidden,
    comingUp: visits,
    cues: cueList(input.cueInputs, now),
    notes: input.notes,
    wall: input.wall,
    tuning: deviceTuning(carouselPages(input.wall, visits, rows)),
  };
  const drawn = {
    localDate: content.localDate,
    dateLabel: content.dateLabel,
    fullDate: content.fullDate,
    header: content.header,
    now: content.now,
    leaving: content.leaving,
    done: content.done,
    nextUp: content.nextUp,
    nextUpAfterDue: content.nextUpAfterDue,
    rows: content.rows,
    rowsHidden: content.rowsHidden,
    comingUp: content.comingUp,
    wall: content.wall,
  };
  return {
    version: fnv1a64(canonicalJson(content)),
    displayVersion: fnv1a64(canonicalJson(drawn)),
    generatedAt: now,
    ...content,
  };
}

function taskLoader(ctx: QueryCtx): (taskId: Id<"tasks">) => Promise<Doc<"tasks"> | null> {
  const cache = new Map<Id<"tasks">, Promise<Doc<"tasks"> | null>>();
  return (taskId: Id<"tasks">): Promise<Doc<"tasks"> | null> => {
    let loaded = cache.get(taskId);
    if (loaded === undefined) {
      loaded = ctx.db.get(taskId);
      cache.set(taskId, loaded);
    }
    return loaded;
  };
}

interface LoadedInstance {
  instance: Doc<"taskInstances">;
  task: Doc<"tasks">;
}

export interface DeviceDay {
  seniorPreferredName: string;
  timezone: string;
  today: string;
  entries: TodayEntry[];
  week: Occurrence[];
  events: OccurrenceJson[];
  liveEvents: Doc<"events">[];
  instances: LoadedInstance[];
  notes: SeniorNoteView[];
}

export async function loadDeviceDay(
  ctx: QueryCtx,
  householdId: Id<"households">,
  now: number,
): Promise<DeviceDay> {
  const [{ household, today, week, events }, entries, notes] = await Promise.all([
    householdWeek(ctx, householdId, now),
    todayInstances(ctx, householdId, now, null),
    activeSeniorNotes(ctx, householdId, now),
  ]);
  const tomorrow = (
    await ctx.db
      .query("taskInstances")
      .withIndex("by_household_date", (q) =>
        q.eq("householdId", householdId).eq("localDate", addDays(today, 1)),
      )
      .collect()
  ).sort(compareDayOrder);
  const todays = await Promise.all(entries.map((e) => ctx.db.get(e.instanceId)));
  const docs = [...todays, ...tomorrow].filter((i) => i !== null);
  const loadTask = taskLoader(ctx);
  const tasks = await Promise.all(docs.map((i) => loadTask(i.taskId)));
  const instances = docs.flatMap((instance, n): LoadedInstance[] => {
    const task = tasks[n] ?? null;
    return task === null ? [] : [{ instance, task }];
  });
  return {
    seniorPreferredName: household.seniorPreferredName,
    timezone: household.timezone,
    today,
    entries,
    week,
    events: week.map(occurrenceJson),
    liveEvents: events,
    instances,
    notes,
  };
}

export function splitEvents<T extends Pick<DayEvent, "localDate">>(
  events: T[],
  today: string,
): { eventsToday: T[]; upcoming: T[] } {
  return {
    eventsToday: events.filter((e) => e.localDate === today),
    upcoming: events.filter((e) => e.localDate > today),
  };
}

function todayItems({ week, instances, today }: DeviceDay): TodayItems {
  const tasks = instances
    .filter(({ instance }) => instance.localDate === today)
    .map(({ task }) => [task._id, task] as const);
  return {
    occurrences: week.filter((occurrence) => occurrence.localDate === today),
    tasks: [...new Map(tasks).values()],
  };
}

interface WallDay {
  day: DeviceDay;
  leaving: OccurrenceJson | null;
  wall: Wall;
  undrawable: string[];
}

async function loadWallDay(
  ctx: QueryCtx,
  householdId: Id<"households">,
  now: number,
): Promise<WallDay> {
  const [day, rows, ranking] = await Promise.all([
    loadDeviceDay(ctx, householdId, now),
    entriesInOrder(ctx, householdId),
    rankingOf(ctx, householdId),
  ]);
  const leaving = leavingEvent(day.events, day.entries, day.timezone, now);
  const sources = wallSources(rows, day.notes, ranking, day);
  const wall = wallFrom(sources, dayPlan(todayItems(day), leaving, now));
  return { day, leaving, wall, undrawable: sources.undrawable };
}

function deviceStateInput({ day, leaving, wall }: WallDay, now: number): DeviceStateInput {
  return {
    seniorPreferredName: day.seniorPreferredName,
    timezone: day.timezone,
    tasks: day.entries,
    ...splitEvents(day.events, day.today),
    ahead: expandOccurrences(
      day.liveEvents,
      day.timezone,
      day.today,
      addDays(day.today, AHEAD_DAYS),
    ).map(occurrenceJson),
    leaving,
    cueInputs: day.instances.map(({ instance, task }) => ({
      entry: instanceDayTask(instance, task, now),
      timing: instance,
      steps: escalationSteps(task),
    })),
    notes: day.notes,
    wall,
  };
}

export async function loadWallState(
  ctx: QueryCtx,
  householdId: Id<"households">,
  now: number,
): Promise<{ state: DeviceState; undrawable: string[] }> {
  const wallDay = await loadWallDay(ctx, householdId, now);
  return {
    state: buildDeviceState(deviceStateInput(wallDay, now), now),
    undrawable: wallDay.undrawable,
  };
}

export async function loadDeviceState(
  ctx: QueryCtx,
  householdId: Id<"households">,
  now: number,
): Promise<DeviceState> {
  return (await loadWallState(ctx, householdId, now)).state;
}
