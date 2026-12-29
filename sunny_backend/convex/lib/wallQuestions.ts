import type { NoulQuestion } from "@typesafe-ai/sdk";
import { canonicalJson, fnv1a64 } from "./contentHash";
import { JEV_MODEL } from "./jevClient";
import type { WallJevState } from "./jevClient";
import { dateLabel, weekdayName } from "./time";
import type { WallSetting } from "./validators";
import type { WallCandidate } from "./wall";

export const MAX_JUDGED_NOTES = 30;

const MIN_JUDGED_NOTES = 2;

export interface WallRequest {
  model: string;
  state: WallJevState;
  questions: Record<string, NoulQuestion>;
}

export interface Judgement {
  request: WallRequest;
  noteKeys: Record<string, string>;
  fingerprint: string;
}

export function noteKey(note: WallCandidate): string {
  const { id, full, shown } = note;
  return fnv1a64(canonicalJson({ id, full, shown }));
}

function shownWords(shown: WallSetting): string {
  switch (shown.show) {
    case "always":
      return "every day";
    case "until":
      return `until ${weekdayName(shown.date)}, ${dateLabel(shown.date)}`;
    case "on":
      return "only today";
  }
}

function importanceQuestion(name: string): NoulQuestion {
  return {
    type: "noul",
    instructions: {
      question: `Is it important that the person reads \`notes.${name}\` today, on the day in \`today\`?`,
      fact: "The person is an older adult with memory difficulties. `notes` are messages on a display on the wall of their home.",
    },
    criteria: {
      true: "The note changes what the person should do, expect or avoid today.",
      false: "The person's day goes the same whether they read the note today or on another day.",
    },
  };
}

export function judgementOf(
  notesInPlainOrder: WallCandidate[],
  schedule: string[],
  today: string,
): Judgement | null {
  if (notesInPlainOrder.length < MIN_JUDGED_NOTES) return null;
  const named = notesInPlainOrder
    .slice(0, MAX_JUDGED_NOTES)
    .map((note, i) => ({ name: `note_${i + 1}`, note }));
  const request: WallRequest = {
    model: JEV_MODEL,
    state: {
      today: {
        weekday: weekdayName(today),
        date: dateLabel(today),
        ...(schedule.length === 0 ? {} : { schedule }),
      },
      notes: Object.fromEntries(
        named.map(({ name, note }) => [name, { text: note.full, shown: shownWords(note.shown) }]),
      ),
    },
    questions: Object.fromEntries(named.map(({ name }) => [name, importanceQuestion(name)])),
  };
  const noteKeys = Object.fromEntries(named.map(({ name, note }) => [name, noteKey(note)]));
  return { request, noteKeys, fingerprint: fnv1a64(canonicalJson({ request, noteKeys })) };
}
