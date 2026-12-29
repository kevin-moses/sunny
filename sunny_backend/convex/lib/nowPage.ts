import type { DeviceState, NowTask } from "./deviceState";
import { nextUpTail } from "./deviceWording";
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

function cardOf(state: DeviceState): NowPageCard {
  const task = dueNowTask(state);
  if (task !== null) {
    const { label, time, pillDescription, step } = task;
    return { kind: "task", lead: taskLead(state, task), label, time, pillDescription, step };
  }
  if (state.leaving !== null) return { kind: "leaving", ...state.leaving };
  return { kind: "clear", allDone: state.now.allDone };
}

export function nowPageOf(state: DeviceState): NowPage {
  const next = state.nextUpAfterDue;
  return {
    header: state.header,
    date: state.fullDate,
    card: cardOf(state),
    next: next === null ? null : `${next.title}${nextUpTail(next.day, next.clock)}`,
    notes: state.wall.notes.slice(0, NOW_NOTES).map(({ line }) => line),
    numbers: state.wall.numbers,
  };
}
