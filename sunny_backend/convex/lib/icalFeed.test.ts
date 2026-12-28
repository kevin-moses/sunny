import { describe, expect, it } from "vitest";
import { FeedUnavailable, icloudFeedUrl, readFeed } from "./icalFeed";

const ZONE = "America/New_York";
const NOW = Date.parse("2026-12-27T17:00:00Z");

const NEW_YORK = `BEGIN:VTIMEZONE
TZID:America/New_York
BEGIN:DAYLIGHT
TZOFFSETFROM:-0500
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
DTSTART:20070311T020000
TZNAME:EDT
TZOFFSETTO:-0400
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:-0400
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
DTSTART:20071104T020000
TZNAME:EST
TZOFFSETTO:-0500
END:STANDARD
END:VTIMEZONE`;

function calendar(...events: string[]): string {
  const body = events.map((e) => `BEGIN:VEVENT\n${e}\nEND:VEVENT`).join("\n");
  return `BEGIN:VCALENDAR\nVERSION:2.0\nX-WR-CALNAME:Home\n${NEW_YORK}\n${body}\nEND:VCALENDAR\n`.replace(
    /\n/g,
    "\r\n",
  );
}

function at(uid: string, start: string, end: string, extra = "SUMMARY:Dentist"): string {
  return `UID:${uid}\nDTSTART;TZID=America/New_York:${start}\nDTEND;TZID=America/New_York:${end}\n${extra}`;
}

describe("icloudFeedUrl", () => {
  it("accepts a published iCloud link as https", () => {
    expect(icloudFeedUrl(" webcal://p72-caldav.icloud.com/published/2/abc\n")).toBe(
      "https://p72-caldav.icloud.com/published/2/abc",
    );
  });

  it.each([
    "",
    "not a link",
    "http://p72-caldav.icloud.com/published/2/abc",
    "https://p72-caldav.icloud.com/other/2/abc",
    "https://p72-caldav.icloud.com:8443/published/2/abc",
    "https://user:pw@p72-caldav.icloud.com/published/2/abc",
    "https://icloud.com.evil.example/published/2/abc",
    "https://localhost/published/2/abc",
  ])("refuses %s", (link) => {
    expect(icloudFeedUrl(link)).toBeNull();
  });
});

describe("readFeed", () => {
  it("reads an appointment with its name, length and place", () => {
    const feed = readFeed(
      calendar(
        at(
          "a",
          "20270105T093000",
          "20270105T101500",
          "SUMMARY:Eye exam\\, Dr. Rao\nLOCATION:12 Main St\\nSuite 4",
        ),
      ),
      ZONE,
      NOW,
    );
    expect(feed).toEqual({
      name: "Home",
      through: "2027-03-27",
      unreadUids: [],
      items: [
        {
          key: "a",
          uid: "a",
          title: "Eye exam, Dr. Rao",
          startsOn: "2027-01-05",
          startTime: "09:30",
          durationMinutes: 45,
          place: "12 Main St Suite 4",
        },
      ],
    });
  });

  it("converts UTC and keeps floating times in the household's zone", () => {
    const { items } = readFeed(
      calendar(
        "UID:utc\nDTSTART:20270105T150000Z\nDTEND:20270105T160000Z\nSUMMARY:Call",
        "UID:floating\nDTSTART:20270106T150000\nDTEND:20270106T160000\nSUMMARY:Lunch",
      ),
      ZONE,
      NOW,
    );
    expect(items.map((i) => [i.key, i.startTime])).toEqual([
      ["utc", "10:00"],
      ["floating", "15:00"],
    ]);
  });

  it("leaves out all-day, cancelled, past and far-off events", () => {
    const { items } = readFeed(
      calendar(
        "UID:birthday\nDTSTART;VALUE=DATE:20270105\nDTEND;VALUE=DATE:20270106\nSUMMARY:Birthday",
        at("cancelled", "20270105T090000", "20270105T100000", "SUMMARY:X\nSTATUS:CANCELLED"),
        at("past", "20261226T090000", "20261226T100000"),
        at("far", "20270901T090000", "20270901T100000"),
      ),
      ZONE,
      NOW,
    );
    expect(items).toEqual([]);
  });

  it("reads repeats as dates, with skipped and moved ones, across the clock change", () => {
    const { items } = readFeed(
      calendar(
        at(
          "weekly",
          "20260302T140000",
          "20260302T150000",
          "SUMMARY:Physio\nRRULE:FREQ=WEEKLY\nEXDATE;TZID=America/New_York:20270104T140000",
        ),
        at(
          "weekly",
          "20270112T110000",
          "20270112T120000",
          "SUMMARY:Physio (moved)\nRECURRENCE-ID;TZID=America/New_York:20270111T140000",
        ),
        at("other", "20200106T140000", "20200106T150000"),
      ),
      ZONE,
      NOW,
    );
    expect(items.slice(0, 3).map((i) => [i.startsOn, i.startTime, i.title])).toEqual([
      ["2026-12-28", "14:00", "Physio"],
      ["2027-01-12", "11:00", "Physio (moved)"],
      ["2027-01-18", "14:00", "Physio"],
    ]);
    expect(items.at(-1)).toMatchObject({ startsOn: "2027-03-22", startTime: "14:00" });
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it("keeps one of two copies of the same appointment", () => {
    const { items } = readFeed(
      calendar(
        at("b", "20270105T090000", "20270105T100000"),
        at("a", "20270105T090000", "20270105T100000"),
      ),
      ZONE,
      NOW,
    );
    expect(items.map((i) => i.key)).toEqual(["a"]);
  });

  it("names an untitled event and drops a length over a day", () => {
    const { items } = readFeed(
      calendar(at("a", "20270105T090000", "20270108T100000", "SUMMARY:")),
      ZONE,
      NOW,
    );
    expect(items[0]).toMatchObject({ title: "Appointment", durationMinutes: null });
  });

  it("reads the other events when one cannot be read", () => {
    const { items, unreadUids } = readFeed(
      calendar(
        "UID:broken\nDTSTART:garbage\nSUMMARY:X",
        at("endless", "20260101T090000", "20260101T090001", "SUMMARY:X\nRRULE:FREQ=SECONDLY"),
        "DTSTART:20270105T150000Z\nSUMMARY:No id",
        at("good", "20270105T090000", "20270105T100000"),
      ),
      ZONE,
      NOW,
    );
    expect(items.map((i) => i.key)).toEqual(["good"]);
    expect(unreadUids).toEqual(["broken", "endless"]);
  });

  it("finds a repeat that was moved here from beyond the last day", () => {
    const { items } = readFeed(
      calendar(
        at("yearly", "20250615T090000", "20250615T100000", "SUMMARY:Checkup\nRRULE:FREQ=YEARLY"),
        at(
          "yearly",
          "20270110T090000",
          "20270110T100000",
          "SUMMARY:Checkup\nRECURRENCE-ID;TZID=America/New_York:20270615T090000",
        ),
      ),
      ZONE,
      NOW,
    );
    expect(items.map((i) => i.startsOn)).toEqual(["2027-01-10"]);
  });

  it("keeps every later date when a series changes from one date on", () => {
    const { items } = readFeed(
      calendar(
        at("s", "20270105T090000", "20270105T100000", "SUMMARY:Physio\nRRULE:FREQ=WEEKLY;COUNT=4"),
        at(
          "s",
          "20270112T110000",
          "20270112T120000",
          "SUMMARY:Physio\nRECURRENCE-ID;RANGE=THISANDFUTURE;TZID=America/New_York:20270112T090000",
        ),
      ),
      ZONE,
      NOW,
    );
    expect(items.map((i) => `${i.startsOn} ${i.startTime}`)).toEqual([
      "2027-01-05 09:00",
      "2027-01-12 11:00",
      "2027-01-19 11:00",
      "2027-01-26 11:00",
    ]);
  });

  it("gives a moved evening date its own local date when it is written in UTC", () => {
    const { items } = readFeed(
      calendar(
        at("s", "20270105T200000", "20270105T210000", "SUMMARY:Class\nRRULE:FREQ=DAILY;COUNT=3"),
        at(
          "s",
          "20270106T180000",
          "20270106T190000",
          "SUMMARY:Class\nRECURRENCE-ID:20270107T010000Z",
        ),
      ),
      ZONE,
      NOW,
    );
    expect(items.map((i) => [i.key, i.startTime])).toEqual([
      ["s/2027-01-05", "20:00"],
      ["s/2027-01-06", "18:00"],
      ["s/2027-01-07", "20:00"],
    ]);
  });

  it.each([
    ["in another time zone", "RECURRENCE-ID:20270112T140000Z"],
    ["with the series' old time", "RECURRENCE-ID;TZID=America/New_York:20270112T080000"],
  ])("shows a moved date once when its original is written %s", (_name, original) => {
    const { items } = readFeed(
      calendar(
        at("s", "20270105T090000", "20270105T100000", "SUMMARY:Physio\nRRULE:FREQ=WEEKLY;COUNT=2"),
        at("s", "20270113T150000", "20270113T160000", `SUMMARY:Physio\n${original}`),
      ),
      ZONE,
      NOW,
    );
    expect(items.map((i) => i.startsOn)).toEqual(["2027-01-05", "2027-01-13"]);
  });

  it("does not guess the time of an entry whose time zone is not defined", () => {
    const { items, unreadUids } = readFeed(
      calendar(
        "UID:far\nSUMMARY:X\nDTSTART;TZID=Nowhere/Unknown:20270105T100000",
        at("good", "20270105T090000", "20270105T100000"),
      ),
      ZONE,
      NOW,
    );
    expect(items.map((i) => i.key)).toEqual(["good"]);
    expect(unreadUids).toEqual(["far"]);
  });

  it("reads past an all-day series and finds the date that was given a time", () => {
    const { items, unreadUids } = readFeed(
      calendar(
        "UID:d\nSUMMARY:Visit\nDTSTART;VALUE=DATE:20270105\nRRULE:FREQ=WEEKLY;COUNT=3",
        at(
          "d",
          "20270112T100000",
          "20270112T110000",
          "SUMMARY:Visit\nRECURRENCE-ID;VALUE=DATE:20270112",
        ),
      ),
      ZONE,
      NOW,
    );
    expect(unreadUids).toEqual([]);
    expect(items.map((i) => `${i.startsOn} ${i.startTime}`)).toEqual(["2027-01-12 10:00"]);
  });

  it("gives two different events with one id their own keys", () => {
    const { items } = readFeed(
      calendar(
        at("a", "20270105T090000", "20270105T100000"),
        at("a", "20270106T090000", "20270106T100000"),
      ),
      ZONE,
      NOW,
    );
    expect(new Set(items.map((i) => i.key)).size).toBe(2);
  });

  it("keeps the nearest whole days when there are too many events", () => {
    const daily = Array.from({ length: 6 }, (_, n) =>
      at(
        `d${n}`,
        `20260101T0${n}0000`,
        `20260101T0${n}3000`,
        `SUMMARY:Daily ${n}\nRRULE:FREQ=DAILY`,
      ),
    );
    const { items, through } = readFeed(calendar(...daily), ZONE, NOW);
    expect(items.length).toBeGreaterThan(190);
    expect(items.length % 6).toBe(0);
    expect(items.at(-1)!.startsOn).toBe(through);
  });

  it("does not cut a character in half at the title limit", () => {
    const { items } = readFeed(
      calendar(
        at("a", "20270105T090000", "20270105T100000", `SUMMARY:${"x".repeat(199)}\u{1F600}`),
      ),
      ZONE,
      NOW,
    );
    expect(items[0]!.title).toBe("x".repeat(199));
  });

  it.each([
    ["a web page", "<html>Not found</html>"],
    ["an empty calendar", calendar()],
    ["a cut-off file", calendar(at("a", "20270105T090000", "20270105T100000")).slice(0, -40)],
  ])("refuses %s", (_, text) => {
    expect(() => readFeed(text, ZONE, NOW)).toThrow(FeedUnavailable);
  });
});
