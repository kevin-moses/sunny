import type { Doc } from "../_generated/dataModel";
import { appointmentRead, readAnswers } from "./mailJudge";
import type { AppointmentRef } from "./mailTypes";
import { escalatedEffect } from "./mailFacts";
import { localDate } from "./time";

export interface AppointmentReading {
  change: "new" | "reschedule" | "cancel" | "unknown";
  slot: AppointmentRef | null;
  previous: AppointmentRef | null;
}

export function appointmentIn(item: Doc<"mailItems">, timezone: string): AppointmentReading | null {
  const { judgeAnswers, receivedAt } = item;
  const verdict =
    judgeAnswers === undefined || receivedAt === undefined
      ? null
      : appointmentRead(readAnswers(judgeAnswers, localDate(receivedAt, timezone), null));
  if (verdict?.change === "cancel") {
    return { change: "cancel", slot: null, previous: verdict.previous };
  }
  const proposed = escalatedEffect(item)?.proposed;
  if (verdict === null) {
    return proposed === undefined ? null : { change: "unknown", slot: proposed, previous: null };
  }
  const { kind, date, time } = verdict.appointment;
  return {
    change: verdict.change,
    slot: proposed ?? { kind, date, time },
    previous: verdict.change === "reschedule" ? verdict.previous : null,
  };
}

export function appointmentDate({ slot, previous }: AppointmentReading): string | null {
  return (slot ?? previous)?.date ?? null;
}
