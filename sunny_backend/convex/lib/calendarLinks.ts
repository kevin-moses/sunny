import { fetchSmallFile } from "./http";
import { icsInstant, parseIcs } from "./icsFile";
import type { CalendarLink, EventDetails, MailVerdict } from "./mailTypes";
import { MINUTE_MS, localDate, localTime } from "./time";

const MAX_CALENDAR_LINKS = 4;
const FILE_TIMEOUT_MS = 8_000;
const MAX_FILE_BYTES = 100 * 1024;
const TEMPLATE_HOST = "calendar.google.com";
const TEMPLATE_PATH = /^(?:\/calendar)?\/(?:render|event)$/;

function httpsUrl(href: string): URL | null {
  if (!URL.canParse(href)) return null;
  const url = new URL(href);
  const plain = url.port === "" && url.username === "" && url.password === "";
  return url.protocol === "https:" && plain ? url : null;
}

function belongsTo(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function templateDetails(url: URL, timezone: string): EventDetails | null {
  const params = url.searchParams;
  if (params.get("action")?.toUpperCase() !== "TEMPLATE") return null;
  const zone = params.get("ctz") ?? undefined;
  const [from = "", to = ""] = (params.get("dates") ?? "").split("/");
  const start = icsInstant(from, zone, timezone);
  const end = icsInstant(to, zone, timezone);
  if (start === null) return null;
  return {
    date: localDate(start, timezone),
    time: localTime(start, timezone),
    durationMinutes: end !== null && end > start ? Math.round((end - start) / MINUTE_MS) : null,
    place: params.get("location"),
  };
}

function calendarLink(href: string, senderDomain: string, timezone: string): CalendarLink | null {
  const url = httpsUrl(href);
  if (url === null) return null;
  if (url.hostname === TEMPLATE_HOST && TEMPLATE_PATH.test(url.pathname)) {
    const details = templateDetails(url, timezone);
    return details === null ? null : { kind: "template", details };
  }
  return belongsTo(url.hostname, senderDomain) && /\.ics$/i.test(url.pathname)
    ? { kind: "file", url: url.href }
    : null;
}

export function calendarLinks(
  hrefs: string[],
  senderDomain: string,
  timezone: string,
): CalendarLink[] {
  return [...new Set(hrefs)]
    .map((href) => calendarLink(href, senderDomain, timezone))
    .filter((link) => link !== null)
    .slice(0, MAX_CALENDAR_LINKS);
}

async function detailsInFile(url: string, timezone: string): Promise<EventDetails | null> {
  let text: string | null;
  try {
    text = await fetchSmallFile(url, "text/calendar", FILE_TIMEOUT_MS, MAX_FILE_BYTES);
  } catch {
    return null;
  }
  const file = text === null ? null : parseIcs(text, timezone);
  if (file === null || file.start === null) return null;
  return { ...file.start, durationMinutes: file.durationMinutes, place: file.location };
}

export async function calendarDataFor(
  links: CalendarLink[],
  verdict: MailVerdict,
  timezone: string,
): Promise<EventDetails | null> {
  if (verdict.kind !== "appointment" || verdict.change === "cancel") return null;
  const { date, time } = verdict.appointment;
  const isForIt = (details: EventDetails) => details.date === date && details.time === time;
  const template = links.find((link) => link.kind === "template" && isForIt(link.details));
  if (template?.kind === "template") return template.details;
  const file = links.find((link) => link.kind === "file");
  const details = file === undefined ? null : await detailsInFile(file.url, timezone);
  if (details !== null && isForIt(details)) return details;
  if (file !== undefined) console.log("A calendar link in an email gave no details");
  return null;
}
