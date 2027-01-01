import type { IcsEvent } from "./mailTypes";
import { oneLine } from "./text";
import {
  MINUTE_MS,
  canonicalTimezone,
  localDate,
  localTime,
  wallClockMs,
  zonedInstant,
} from "./time";

interface IcsLine {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseIcsLine(line: string): IcsLine | null {
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === ":" && !quoted) {
      const [name = "", ...rawParams] = line.slice(0, i).split(";");
      const params: Record<string, string> = {};
      for (const p of rawParams) {
        const eq = p.indexOf("=");
        if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
      }
      return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
    }
  }
  return null;
}

function unescapeIcs(value: string): string {
  return oneLine(
    value.replace(/\\([nN,;\\])/g, (_, ch: string) => (ch === "n" || ch === "N" ? " " : ch)),
  );
}

const ICS_DATE_TIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(?:\d{2})?(Z?)$/;

export function icsInstant(
  value: string,
  tzid: string | undefined,
  timezone: string,
): number | null {
  const m = ICS_DATE_TIME.exec(value.trim());
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  const time = `${m[4]}:${m[5]}`;
  try {
    if (m[6] === "Z") return wallClockMs(date, time);
    const zone = tzid === undefined ? timezone : canonicalTimezone(tzid.replace(/^\//, ""));
    return zone === null ? null : zonedInstant(date, time, zone);
  } catch {
    return null;
  }
}

function lineInstant(line: IcsLine | undefined, timezone: string): number | null {
  return line === undefined ? null : icsInstant(line.value, line.params.TZID, timezone);
}

function durationMinutes(value: string | undefined): number | null {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(
    value?.trim() ?? "",
  );
  if (!m) return null;
  const [, w = "0", d = "0", h = "0", mi = "0"] = m;
  const total = ((Number(w) * 7 + Number(d)) * 24 + Number(h)) * 60 + Number(mi);
  return total > 0 ? total : null;
}

const RECURRENCE_PROPS = ["RRULE", "RDATE", "RECURRENCE-ID"];

const ICS_METHODS: Record<string, IcsEvent["method"]> = {
  REQUEST: "REQUEST",
  CANCEL: "CANCEL",
  REPLY: "REPLY",
};

export function parseIcs(text: string, timezone: string): IcsEvent | null {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n")
    .map(parseIcsLine)
    .filter((l): l is IcsLine => l !== null);
  let method = "";
  let depth = 0;
  let state: "before" | "inside" | "done" = "before";
  const props = new Map<string, IcsLine>();
  for (const line of lines) {
    const value = line.value.trim().toUpperCase();
    if (line.name === "BEGIN") {
      if (state === "before" && value === "VEVENT") state = "inside";
      else if (state === "inside") depth += 1;
    } else if (line.name === "END") {
      if (state === "inside" && depth === 0 && value === "VEVENT") state = "done";
      else if (state === "inside") depth -= 1;
    } else if (state === "inside" && depth === 0) {
      if (!props.has(line.name)) props.set(line.name, line);
    } else if (state !== "inside" && line.name === "METHOD") {
      method = value;
    }
  }
  const uid = props.get("UID")?.value.trim() ?? "";
  if (uid === "") return null;
  const start = lineInstant(props.get("DTSTART"), timezone);
  const end = lineInstant(props.get("DTEND"), timezone);
  const cancelled = props.get("STATUS")?.value.trim().toUpperCase() === "CANCELLED";
  const location = unescapeIcs(props.get("LOCATION")?.value ?? "");
  const sequence = props.get("SEQUENCE")?.value.trim() ?? "";
  return {
    method: cancelled ? "CANCEL" : (ICS_METHODS[method] ?? "OTHER"),
    uid,
    start:
      start === null
        ? null
        : { date: localDate(start, timezone), time: localTime(start, timezone) },
    durationMinutes:
      start !== null && end !== null && end > start
        ? Math.round((end - start) / MINUTE_MS)
        : durationMinutes(props.get("DURATION")?.value),
    summary: unescapeIcs(props.get("SUMMARY")?.value ?? ""),
    location: location === "" ? null : location,
    recurring: RECURRENCE_PROPS.some((name) => props.has(name)),
    sequence: /^\d{1,9}$/.test(sequence) ? Number(sequence) : 0,
  };
}
