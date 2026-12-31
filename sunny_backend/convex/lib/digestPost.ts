import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { lastDigestAt } from "./chatPosts";
import { ITEMS_READ_CAP, gatherDigestMail } from "./digestMail";
import type { DigestMail, MailEntry, MailGroup, MailReading } from "./digestMail";
import { when } from "./mailProse";
import { householdOccurrences } from "./occurrences";
import type { Occurrence } from "./occurrences";
import { ellipsize, joinLines } from "./text";
import { addDays, dateLabel, formatTime12, localDate, localTime } from "./time";

const AHEAD_DAYS = 60;
const MAX_AHEAD = 8;
const MAX_NAME = 60;

interface DigestPost {
  body: string;
  notice: string;
}

interface Section {
  title: string;
  lines: string[];
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function capped(lines: string[], max: number): string[] {
  const more = lines.length - max;
  return more > 0 ? [...lines.slice(0, max), `- and ${more} more`] : lines;
}

function entryLines(entries: MailEntry[]): string[] {
  return entries.map(({ sender, detail }) => `- ${ellipsize(sender, MAX_NAME)}: ${detail}`);
}

function sendersLine(entries: MailEntry[], about = ""): string[] {
  if (entries.length === 0) return [];
  const counts = new Map<string, number>();
  for (const { sender } of entries) {
    const name = ellipsize(sender, MAX_NAME);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const names = [...counts].map(([name, count]) => (count === 1 ? name : `${name} (${count})`));
  return [`- ${plural(entries.length, "email", "emails")}${about}: ${names.join(", ")}`];
}

function readingLines(reading: MailReading, timezone: string): string[] {
  switch (reading.kind) {
    case "disconnected":
      return ["- Sunny cannot read email right now. Reconnect Gmail in Settings."];
    case "stopped": {
      const date = localDate(reading.since, timezone);
      const time = formatTime12(localTime(reading.since, timezone));
      return [`- Sunny has not been able to read new email since ${dateLabel(date)} at ${time}.`];
    }
    case "not_connected":
    case "reading":
      return [];
  }
}

function inGroup({ entries }: DigestMail, group: MailGroup): MailEntry[] {
  return entries.filter((entry) => entry.group === group);
}

function needsLines(mail: DigestMail, timezone: string): string[] {
  const lines = [
    ...readingLines(mail.reading, timezone),
    ...(mail.isCutOff
      ? [`- Only the last ${ITEMS_READ_CAP} emails are covered here. Please look at the inbox.`]
      : []),
    ...entryLines(inGroup(mail, "needs")),
    ...sendersLine(inGroup(mail, "accounts"), " about account security"),
  ];
  const nothing =
    lines.length === 0 && inGroup(mail, "unsure").length === 0 && mail.reading.kind === "reading";
  return nothing ? ["No email needs you."] : lines;
}

function nearDay(date: string, today: string): string {
  if (date === today) return "Today, ";
  return date === addDays(today, 1) ? "Tomorrow, " : "";
}

function aheadLine({ event, localDate: date }: Occurrence, today: string): string {
  const repeats = event.repeatDays === undefined ? "" : " (repeats)";
  const title = ellipsize(joinLines(event.title), MAX_NAME);
  return `- ${nearDay(date, today)}${when(date, event.startTime)}: ${title}${repeats}`;
}

async function nextOccurrences(
  ctx: QueryCtx,
  household: Doc<"households">,
  today: string,
  now: number,
): Promise<Occurrence[]> {
  const ahead = await householdOccurrences(
    ctx,
    household._id,
    household.timezone,
    today,
    addDays(today, AHEAD_DAYS),
  );
  const seen = new Set<string>();
  return ahead.filter(({ event, startsAt }) => {
    if (startsAt <= now || seen.has(event._id)) return false;
    seen.add(event._id);
    return true;
  });
}

function noticeLine(mail: DigestMail): string[] {
  const { reading } = mail;
  const needs = inGroup(mail, "needs").length + inGroup(mail, "accounts").length;
  const unsure = inGroup(mail, "unsure").length;
  return [
    ...(reading.kind === "disconnected" || reading.kind === "stopped"
      ? ["Sunny is not reading email."]
      : []),
    ...(needs > 0 ? [`${plural(needs, "email needs", "emails need")} you.`] : []),
    ...(unsure > 0 ? [`${plural(unsure, "email", "emails")} to check.`] : []),
  ];
}

function layOut(sections: Section[], day: string): string {
  const filled = sections.filter(({ lines }) => lines.length > 0);
  if (filled.length === 1) return day;
  return filled.map(({ title, lines }) => [title, ...lines].join("\n")).join("\n\n");
}

export async function digestPost(
  ctx: QueryCtx,
  household: Doc<"households">,
  digest: Doc<"digests">,
  day: string,
  now: number,
): Promise<DigestPost> {
  const today = localDate(now, household.timezone);
  const since = await lastDigestAt(ctx, household._id, now);
  const [mail, ahead] = await Promise.all([
    gatherDigestMail(ctx, household, since, now),
    nextOccurrences(ctx, household, today, now),
  ]);
  const dayTitle = digest.localDate === today ? "TODAY" : dateLabel(digest.localDate).toUpperCase();
  const comingUp = ahead.map((occurrence) => aheadLine(occurrence, today));
  const sections = [
    { title: "NEEDS YOU", lines: needsLines(mail, household.timezone) },
    { title: "SUNNY WAS NOT SURE ABOUT", lines: entryLines(inGroup(mail, "unsure")) },
    { title: "ALSO FROM EMAIL", lines: entryLines(inGroup(mail, "updates")) },
    { title: "COMING UP", lines: capped(comingUp, MAX_AHEAD) },
    { title: dayTitle, lines: [day] },
    { title: "FILTERED OUT", lines: sendersLine(inGroup(mail, "filtered")) },
  ];
  const counts = noticeLine(mail).join(" ");
  return { body: layOut(sections, day), notice: counts === "" ? day : `${counts}\n${day}` };
}
