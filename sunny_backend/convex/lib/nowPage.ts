import type { DeviceState, ItemType, NowTask } from "./deviceState";
import { nextUpTail } from "./deviceWording";
import { cleanText } from "./frameText";
import type { LeavingCard } from "./leaving";
import type { TaskStep } from "./taskSteps";
import { NOW_NOTES } from "./wall";
import type { NowNumber } from "./wall";

export type NowLead = "Now" | "Later" | "Still to do";

export type NowPageCard =
  | { kind: "clear"; allDone: boolean }
  | {
      kind: "task";
      lead: NowLead;
      label: string;
      time: string;
      pillDescription: string | null;
      step: TaskStep | null;
    }
  | ({ kind: "leaving" } & LeavingCard);

export interface NowPage {
  header: string;
  date: string;
  card: NowPageCard;
  next: string | null;
  notes: string[];
  numbers: NowNumber[];
}

export function dueNowTask(state: DeviceState): NowTask | null {
  const task = state.now.task;
  return task !== null && !task.early ? task : null;
}

export function taskLead(state: DeviceState, task: NowTask): NowLead {
  if (state.cues.some((cue) => cue.instanceId === task.instanceId && cue.snoozed)) return "Later";
  return task.overdue ? "Still to do" : "Now";
}

const TYPE_WORDS: Record<ItemType, string> = {
  medication: "Medication",
  appointment: "Appointment",
  routine: "Routine",
  checklist: "Checklist",
  reminder: "Reminder",
  event: "Event",
};

export function drawnLabel(text: string, type: ItemType): string {
  return cleanText(text) || TYPE_WORDS[type];
}

export function drawnStep(text: string, index: number): string {
  return cleanText(text) || `Step ${index + 1}`;
}

export function drawnOrNull(text: string | null): string | null {
  return cleanText(text ?? "") || null;
}

export function drawnLeaving(card: LeavingCard): LeavingCard {
  return {
    ...card,
    label: drawnLabel(card.label, "event"),
    driver: drawnOrNull(card.driver),
    place: drawnOrNull(card.place),
    directions: card.directions.map(drawnStep),
  };
}

function cardOf(state: DeviceState): NowPageCard {
  const task = dueNowTask(state);
  if (task !== null) {
    const { label, type, time, pillDescription, step } = task;
    return {
      kind: "task",
      lead: taskLead(state, task),
      label: drawnLabel(label, type),
      time,
      pillDescription: drawnOrNull(pillDescription),
      step: step === null ? null : { ...step, text: drawnStep(step.text, step.index) },
    };
  }
  if (state.leaving !== null) return { kind: "leaving", ...drawnLeaving(state.leaving) };
  return { kind: "clear", allDone: state.now.allDone };
}

export function nowPageOf(state: DeviceState): NowPage {
  const next = state.nextUpAfterDue;
  return {
    header: cleanText(state.header),
    date: cleanText(state.fullDate),
    card: cardOf(state),
    next:
      next === null
        ? null
        : `${drawnLabel(next.title, next.type)}${nextUpTail(next.day, next.clock)}`,
    notes: state.wall.notes.slice(0, NOW_NOTES).map(({ line }) => line),
    numbers: state.wall.numbers,
  };
}
