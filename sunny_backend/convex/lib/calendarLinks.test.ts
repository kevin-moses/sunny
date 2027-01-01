import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { rawEmail } from "../mailMocks.helpers";
import { invite } from "../mailTriage.helpers";
import { calendarDataFor, calendarLinks } from "./calendarLinks";
import { parseIcs } from "./icsFile";
import { NOW, NY } from "./mailFixtures.helpers";
import { parseGmailMessage } from "./mailParse";
import type { CalendarLink } from "./mailTypes";

const DOMAIN = "clinicplatform.example";
const FILE = `https://app.${DOMAIN}/visits/calendar/v1.ics?token=abc`;
const TEMPLATE =
  "https://calendar.google.com/calendar/render?action=TEMPLATE&text=Visit&dates=20261210T141500/20261210T151500&ctz=America/New_York&location=12%20Canal%20Street";

function linksIn(html: string): CalendarLink[] {
  const raw = rawEmail({
    id: "m1",
    from: `Riverside Physical Therapy <no-reply@${DOMAIN}>`,
    subject: "Visit",
    text: "",
    html,
    receivedAt: NOW,
  });
  return parseGmailMessage(raw, NY)!.calendarLinks;
}

const files = (hrefs: string[]) => calendarLinks(hrefs, DOMAIN, NY);

describe("calendar links in an email", () => {
  test("come from the anchors it shows, decoded and once each", () => {
    const href = FILE.replace("?token=abc", "?token=abc&amp;v=2");
    expect(linksIn(`<p><a class="b" href="${href}">Add</a> <a href='${href}'>Add</a></p>`)).toEqual(
      [{ kind: "file", url: `${FILE}&v=2` }],
    );
  });

  test.each([
    `<div style="display:none"><a href="${FILE}">Add</a></div>`,
    `<a style="font-size:0" href="${FILE}">Add</a>`,
    `<a hidden href="${FILE}">Add</a>`,
    `<!-- <a href="${FILE}">Add</a> -->`,
    `<p data-href="${FILE}">Add</p>`,
  ])("are not taken from hidden content: %s", (html) => {
    expect(linksIn(html)).toEqual([]);
  });

  test.each([
    "https://app.clinicplatform.example/visits/1/confirm",
    "https://app.clinicplatform.example/visits/1/cancel?next=v1.ics",
    "http://app.clinicplatform.example/v1.ics",
    "https://app.clinicplatform.example:8443/v1.ics",
    "https://user:pw@app.clinicplatform.example/v1.ics",
    "https://evilclinicplatform.example/v1.ics",
    "https://clinicplatform.example.attacker.example/v1.ics",
    "https://calendar.google.com/calendar/render?action=EDIT&dates=20261210T141500/20261210T151500",
    "https://calendar.google.com/calendar/render?action=TEMPLATE&dates=20261210/20261211",
    "webcal://app.clinicplatform.example/v1.ics",
    "/v1.ics",
  ])("do not include %s", (href) => {
    expect(files([href])).toEqual([]);
  });

  test("are at most four", () => {
    const many = Array.from({ length: 9 }, (_, i) => `https://${DOMAIN}/${i}.ics`);
    expect(files(many)).toHaveLength(4);
  });

  test("a Google link gives its details in the household's time", () => {
    expect(files([TEMPLATE])).toEqual([
      {
        kind: "template",
        details: {
          date: "2026-12-10",
          time: "14:15",
          durationMinutes: 60,
          place: "12 Canal Street",
        },
      },
    ]);
    const utc = TEMPLATE.replace(
      "20261210T141500/20261210T151500",
      "20261210T191500Z/20261210T201500Z",
    );
    expect(files([utc])).toEqual(files([TEMPLATE]));
  });
});

describe("impossible dates", () => {
  test.each(["20261399T000000Z", "20260230T100000Z", "20261210T256100Z", "20260230T100000"])(
    "in a Google link are ignored and the email is still read: %s",
    (start) => {
      const href = TEMPLATE.replace("20261210T141500", start);
      expect(linksIn(`<a href="${href}">Add</a>`)).toEqual([]);
    },
  );

  test.each(["20261399T000000Z", "20260230T100000Z"])(
    "in a calendar file give an event without a start: %s",
    (start) => {
      expect(parseIcs(invite([`DTSTART:${start}`]), NY)).toMatchObject({ start: null });
    },
  );
});

describe("calendarDataFor", () => {
  const ICS = [
    "BEGIN:VCALENDAR",
    "METHOD:PUBLISH",
    "BEGIN:VTIMEZONE",
    "TZID:America/New_York",
    "BEGIN:STANDARD",
    "DTSTART:20071104T020000",
    "TZOFFSETFROM:-0400",
    "TZOFFSETTO:-0500",
    "END:STANDARD",
    "END:VTIMEZONE",
    "BEGIN:VEVENT",
    "UID:visit-1",
    "DTSTART;TZID=America/New_York:20261210T141500",
    "DTEND;TZID=America/New_York:20261210T150000",
    "LOCATION:12 Canal Street\\, Suite 4",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const SLOT = { date: "2026-12-10", time: "14:15" };
  const fetched = vi.fn<typeof fetch>();
  const logged = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetched);
    vi.spyOn(console, "log").mockImplementation(logged);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    fetched.mockReset();
    logged.mockReset();
  });

  const fromLinks = (...hrefs: string[]) => calendarDataFor(files(hrefs), SLOT, NY);

  test("reads the length and place from the file, without following redirects", async () => {
    fetched.mockResolvedValue(new Response(ICS));
    expect(await fromLinks(FILE)).toEqual({
      date: "2026-12-10",
      time: "14:15",
      durationMinutes: 45,
      place: "12 Canal Street, Suite 4",
    });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched.mock.calls[0]).toEqual([
      FILE,
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    ]);
    expect(logged).not.toHaveBeenCalled();
  });

  test.each<[string, () => Promise<Response>]>([
    ["starts at another time", async () => new Response(ICS.replace("T141500", "T141600"))],
    [
      "redirects",
      async () => new Response(null, { status: 302, headers: { location: "https://x.example" } }),
    ],
    ["fails", async () => new Response("no", { status: 500 })],
    ["is too large", async () => new Response(ICS + " ".repeat(100 * 1024))],
    ["is not a calendar", async () => new Response("<html></html>")],
    ["cannot be reached", async () => Promise.reject(new Error(`fetch failed: ${FILE}`))],
  ])("gives nothing when the file %s, and never logs the address", async (_, reply) => {
    fetched.mockImplementation(reply);
    expect(await fromLinks(FILE)).toBeNull();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(DOMAIN);
  });

  test("gives up after eight seconds", async () => {
    vi.useFakeTimers();
    fetched.mockImplementation(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const details = fromLinks(FILE);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await details).toBeNull();
  });

  test("a Google link that matches is used and nothing is fetched", async () => {
    expect(await fromLinks(FILE, TEMPLATE)).toMatchObject({ durationMinutes: 60 });
    expect(fetched).not.toHaveBeenCalled();
  });

  test("only the first of several files is fetched", async () => {
    fetched.mockResolvedValue(new Response(ICS));
    await fromLinks(FILE, `https://${DOMAIN}/2.ics`);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
