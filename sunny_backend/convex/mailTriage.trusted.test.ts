import { describe, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import { NOW } from "./lib/mailFixtures.helpers";
import { ANTHROPIC_URL, JEV_URL, item, jevReply, rows, summaryReply } from "./mailMocks.helpers";
import { MINUTE_MS } from "./lib/time";
import { kinds, setup, useTriageClock } from "./mailTriage.helpers";
import {
  FILE_URL,
  PLATFORM,
  PT_VISIT,
  arrive,
  calendar,
  cancels,
  confirms,
  moves,
  openInbox,
  queued,
  read,
  readQueueInOrder,
  run,
  trust,
  useTool,
} from "./mailTrusted.helpers";

vi.mock("./lib/google", async (original) =>
  (await import("./googleMocks.helpers")).googleMock(await original()),
);
vi.mock("./lib/gmailApi", async (original) =>
  (await import("./googleMocks.helpers")).gmailMock(await original()),
);
vi.mock("./lib/secretBox", async (original) =>
  (await import("./googleMocks.helpers")).secretBoxMock(await original()),
);

useTriageClock();

const PAST = { date: "2026-11-10", time: "09:00" };
const VISIT_LINE = "Physical therapy 2026-12-10 14:15";

async function trustedInbox(file?: () => Promise<Response>) {
  const inbox = openInbox(await setup(), file);
  const first = await read(inbox, "first", confirms(PAST));
  await trust(inbox, first._id);
  return inbox;
}

describe("mail from a sender the caregivers trust", () => {
  test("is asked about before, and goes straight on the calendar after", async () => {
    const inbox = openInbox(await setup());
    const before = await read(inbox, "before", confirms());
    expect(before.effects).toEqual([
      {
        kind: "escalated",
        reason: "unknown_sender",
        pushed: true,
        proposed: { kind: "physical_therapy", ...PT_VISIT },
      },
    ]);
    expect(await calendar(inbox)).toEqual([]);
    await trust(inbox, before._id);
    await readQueueInOrder(inbox);
    const later = await read(inbox, "later", confirms({ date: "2026-12-17", time: "14:15" }));
    expect(kinds(later.effects ?? [])).toEqual(["event_added", "told_caregivers"]);
    expect(await calendar(inbox)).toEqual([VISIT_LINE, "Physical therapy 2026-12-17 14:15"]);
  });

  test("another display name at the same address is not trusted", async () => {
    const inbox = await trustedInbox();
    const other = await read(inbox, "other", confirms(), {
      from: `Hillside Dental <no-reply@${PLATFORM}>`,
    });
    expect(other.effects?.[0]).toMatchObject({ kind: "escalated", reason: "unknown_sender" });
    expect(await calendar(inbox)).toEqual([]);
  });

  test("the name is compared without regard to case and spacing", async () => {
    const inbox = await trustedInbox();
    await read(inbox, "same", confirms(), {
      from: `RIVERSIDE  physical therapy <No-Reply@${PLATFORM}>`,
    });
    expect(await calendar(inbox)).toEqual([VISIT_LINE]);
  });

  test("the trusted name and address without Gmail's verification are not trusted", async () => {
    const inbox = await trustedInbox();
    const forged = await read(inbox, "forged", confirms(), { verified: false });
    expect(forged.effects?.[0]).toMatchObject({ kind: "escalated", reason: "unknown_sender" });
    expect(await calendar(inbox)).toEqual([]);
  });

  test("a request for private details still goes to the caregivers", async () => {
    const inbox = await trustedInbox();
    const taken = await read(
      inbox,
      "taken over",
      confirms(PT_VISIT, { probabilities: { asks_private_details: 0.9 } }),
    );
    expect(taken.effects?.[0]).toMatchObject({ kind: "escalated", reason: "credentials" });
    expect(await calendar(inbox)).toEqual([]);
  });

  test("more than five visits in a day all land and leave the limit to other senders", async () => {
    const inbox = await trustedInbox();
    for (let day = 10; day < 17; day += 1) {
      await read(inbox, `visit ${day}`, confirms({ date: `2026-12-${day}`, time: "14:15" }));
    }
    expect(await calendar(inbox)).toHaveLength(7);
    const other = await read(
      inbox,
      "eye exam",
      {
        yes: ["confirms_appointment"],
        kind: "eye_doctor",
        when: { date: "2026-12-20", time: "10:00" },
      },
      { from: "Lakeside Eye Care <appointments@lakesideeye.example>" },
    );
    expect(other.effects?.[0]).toMatchObject({ kind: "event_added" });
  });
});

describe("a cancellation from a trusted sender", () => {
  test("takes the event off, tells the caregivers with a push and allows a new booking", async () => {
    const inbox = await trustedInbox();
    await read(inbox, "booked", confirms());
    const pushesBefore = (await rows(inbox.h, "notificationOutbox")).length;
    const cancelled = await read(inbox, "cancelled", cancels());
    expect(kinds(cancelled.effects ?? [])).toEqual(["event_cancelled", "told_caregivers"]);
    expect(await calendar(inbox)).toEqual([]);
    const pushes = (await rows(inbox.h, "notificationOutbox")).slice(pushesBefore);
    expect(pushes).toHaveLength(3);
    expect(pushes[0]).toMatchObject({
      kind: "mail_update",
      title: "Sunny took an appointment off the calendar",
    });
    const again = await read(inbox, "booked again", confirms());
    expect(kinds(again.effects ?? [])).toEqual(["event_added", "told_caregivers"]);
    expect(await calendar(inbox)).toEqual([VISIT_LINE]);
  });

  test("with nothing on the calendar posts without a push", async () => {
    const inbox = await trustedInbox();
    const cancelled = await read(inbox, "cancelled", cancels());
    expect(cancelled.effects).toEqual([{ kind: "told_caregivers", pushed: false }]);
  });

  test("after trust is withdrawn only asks", async () => {
    const inbox = await trustedInbox();
    await read(inbox, "booked", confirms());
    const [row] = await rows(inbox.h, "trustedSenders");
    await useTool(inbox.h, "untrust_sender", { trusted_sender_id: row!._id });
    await read(inbox, "cancelled", cancels());
    expect(await calendar(inbox)).toEqual([VISIT_LINE]);
  });
});

describe("the calendar link in a trusted email", () => {
  const file = async () =>
    new Response(
      [
        "BEGIN:VCALENDAR",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        "UID:visit-1",
        "DTSTART;TZID=America/New_York:20261210T141500",
        "DTEND;TZID=America/New_York:20261210T150000",
        "LOCATION:12 Canal Street\\, Suite 4",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n"),
    );
  const html = [
    "<p>Your visit is booked.</p>",
    `<a href="https://app.${PLATFORM}/visits/1/confirm">Confirm session</a>`,
    `<a href="https://app.${PLATFORM}/visits/1/cancel">Cancel</a>`,
    `<a href="https://app.${PLATFORM}/visits/1/reschedule">Reschedule</a>`,
    `<a href="${FILE_URL}">Add to calendar</a>`,
  ].join("");

  test("gives the event its length and address, and no other link is requested", async () => {
    const inbox = await trustedInbox(file);
    const done = await read(inbox, "booked", confirms(), { html });
    expect(inbox.requested).toEqual([FILE_URL]);
    const [event] = await rows(inbox.h, "events");
    expect(event).toMatchObject({ durationMinutes: 45, place: "12 Canal Street, Suite 4" });
    const [link] = await rows(inbox.h, "mailEventLinks");
    expect(link!.appointmentKey).toBe("appt:2026-12-10:14:15:physical therapy");
    expect(done.rule).toBe("new-add");
  });

  test("is not requested for a sender nobody trusts", async () => {
    const inbox = openInbox(await setup(), file);
    await read(inbox, "unknown", confirms(), { html });
    await read(
      inbox,
      "settled",
      { yes: ["confirms_appointment"], kind: "physical_therapy", when: PT_VISIT },
      { html },
    );
    expect(inbox.requested).toEqual([]);
    const [event] = await rows(inbox.h, "events");
    expect(event).toMatchObject({ startsOn: PT_VISIT.date });
    expect(event!.place).toBeUndefined();
  });

  test("that fails still lets the event be added", async () => {
    const inbox = await trustedInbox(async () => new Response("no", { status: 500 }));
    await read(inbox, "booked", confirms(), { html });
    const [event] = await rows(inbox.h, "events");
    expect(event!.place).toBeUndefined();
    expect(await calendar(inbox)).toEqual([VISIT_LINE]);
  });
});

describe("trust that changes while an email is being judged", () => {
  async function whileJudging(change: () => Promise<unknown>, says = confirms()) {
    let changed = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === ANTHROPIC_URL) return await summaryReply("A visit.", init);
        if (url !== JEV_URL) throw new Error(`unexpected fetch ${url}`);
        if (!changed) {
          changed = true;
          await change();
        }
        return jevReply(says, init);
      }),
    );
  }

  test("withdrawn trust puts nothing on the calendar and the email is judged again", async () => {
    const inbox = await trustedInbox();
    const [row] = await rows(inbox.h, "trustedSenders");
    const itemId = await arrive(inbox, "booked", confirms());
    await whileJudging(() => useTool(inbox.h, "untrust_sender", { trusted_sender_id: row!._id }));
    const requeued = await run(inbox, itemId);
    expect(requeued).toMatchObject({ state: "queued", attempt: 1, heldClaims: 1 });
    expect(requeued.effects).toBeUndefined();
    expect(await calendar(inbox)).toEqual([]);
    const judged = await run(inbox, itemId);
    expect(judged.effects?.[0]).toMatchObject({ kind: "escalated", reason: "unknown_sender" });
    expect(await calendar(inbox)).toEqual([]);
  });

  test("new trust has the email judged again as trusted", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "first", confirms(PAST));
    const itemId = await arrive(inbox, "booked", confirms());
    await whileJudging(() => trust(inbox, first._id));
    expect((await run(inbox, itemId)).state).toBe("queued");
    await run(inbox, itemId);
    expect(await calendar(inbox)).toEqual([VISIT_LINE]);
  });
});

describe("re-reading after a sender is trusted", () => {
  const THURSDAY = { date: "2026-12-17", time: "14:15" };

  test("reads the emails one at a time, oldest first, so a cancellation follows its confirmation", async () => {
    const inbox = openInbox(await setup());
    await read(inbox, "confirm A", confirms());
    await read(inbox, "confirm B", confirms(THURSDAY));
    const last = await read(inbox, "cancel A", cancels());
    expect(await trust(inbox, last._id)).toMatchObject({ rereading_emails: 3 });
    expect(await readQueueInOrder(inbox)).toEqual(["confirm A", "confirm B", "cancel A"]);
    expect(await calendar(inbox)).toEqual(["Physical therapy 2026-12-17 14:15"]);
    const [row] = await rows(inbox.h, "trustedSenders");
    expect(row!.rereadQueue).toEqual([]);
  });

  test("a move follows the confirmation it refers to", async () => {
    const inbox = openInbox(await setup());
    await read(inbox, "confirm", confirms());
    const moved = await read(inbox, "move", moves(PT_VISIT, THURSDAY));
    await trust(inbox, moved._id);
    expect(await readQueueInOrder(inbox)).toEqual(["confirm", "move"]);
    expect(await calendar(inbox)).toEqual(["Physical therapy 2026-12-17 14:15"]);
  });

  test("leaves no trace of the first reading and starts with a full allowance of attempts", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "confirm", confirms());
    await inbox.h.t.run(async (ctx) => await ctx.db.patch(first._id, { attempt: 10 }));
    await trust(inbox, first._id);
    expect(await item(inbox.h, first._id)).toMatchObject({ state: "queued", heldClaims: 10 });
    const again = await run(inbox, first._id);
    expect(again).toMatchObject({ state: "done", attempt: 11, judgeRule: "confirmed-appointment" });
    expect(again.escalatedAt).toBeUndefined();
    expect(again.caregiverPost?.postId).not.toBe(first.caregiverPost?.postId);
  });

  test("leaves out visits known to be over, other names and old emails", async () => {
    const inbox = openInbox(await setup());
    await read(inbox, "past", confirms(PAST));
    await read(inbox, "other clinic", confirms(), {
      from: `Hillside Dental <no-reply@${PLATFORM}>`,
    });
    await read(inbox, "old", confirms(THURSDAY), { receivedAt: NOW - 15 * 24 * 60 * MINUTE_MS });
    await read(inbox, "bill", { yes: ["about_bill"] });
    const last = await read(inbox, "confirm", confirms());
    expect(await trust(inbox, last._id)).toMatchObject({ rereading_emails: 2 });
    expect(await readQueueInOrder(inbox)).toEqual(["bill", "confirm"]);
  });

  test("goes on after an email that fails, and after one that is gone from Gmail", async () => {
    const inbox = openInbox(await setup());
    const failing = await read(inbox, "fails", confirms());
    const gone = await read(inbox, "gone", confirms(THURSDAY));
    const last = await read(inbox, "last", confirms({ date: "2026-12-18", time: "09:00" }));
    await trust(inbox, failing._id);
    const { jobId } = await item(inbox.h, failing._id);
    await inbox.h.t.mutation(internal.mailTriage.onMailJobComplete, {
      workId: jobId!,
      context: { itemId: failing._id },
      result: { kind: "failed", error: "boom" },
    });
    expect(await item(inbox.h, failing._id)).toMatchObject({
      state: "done",
      escalatedAt: failing.escalatedAt,
      effects: failing.effects,
    });
    inbox.written.delete("gone");
    expect(await readQueueInOrder(inbox)).toEqual(["gone", "last"]);
    expect(await item(inbox.h, gone._id)).toMatchObject({
      state: "done",
      escalatedAt: gone.escalatedAt,
      effects: gone.effects,
    });
    expect((await item(inbox.h, last._id)).effects?.[0]?.kind).toBe("event_added");
  });

  test("the sweeper rescues a stuck first email", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "first", confirms());
    await read(inbox, "second", confirms(THURSDAY));
    await trust(inbox, first._id);
    await inbox.h.t.mutation(internal.mailTriage.claimItem, { itemId: first._id });
    vi.setSystemTime(NOW + 11 * MINUTE_MS);
    expect(await inbox.h.t.mutation(internal.mailTriage.sweepStuck, {})).toBe(1);
    expect(await readQueueInOrder(inbox)).toEqual(["first", "second"]);
    expect(await calendar(inbox)).toHaveLength(2);
  });

  test("waits while the household is paused", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "first", confirms());
    const { householdId, t } = inbox.h;
    await t.run(async (ctx) => await ctx.db.patch(householdId, { backgroundPaused: true }));
    await trust(inbox, first._id);
    expect((await run(inbox, first._id)).state).toBe("queued");
    await t.run(async (ctx) => await ctx.db.patch(householdId, { backgroundPaused: false }));
    await readQueueInOrder(inbox);
    expect(await calendar(inbox)).toEqual([VISIT_LINE]);
  });

  test("withdrawing trust stops it and leaves every email as it was", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "first", confirms());
    await read(inbox, "second", confirms(THURSDAY));
    const { trusted_sender_id } = await trust(inbox, first._id);
    await useTool(inbox.h, "untrust_sender", { trusted_sender_id });
    expect(await queued(inbox)).toEqual([]);
    expect(await item(inbox.h, first._id)).toMatchObject({
      state: "done",
      effects: first.effects,
      escalatedAt: first.escalatedAt,
    });
    expect(await calendar(inbox)).toEqual([]);
  });

  test("trusting again at once still reads one email at a time", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "first", confirms());
    await read(inbox, "second", cancels());
    const { trusted_sender_id } = await trust(inbox, first._id);
    await useTool(inbox.h, "untrust_sender", { trusted_sender_id });
    expect(await trust(inbox, first._id)).toMatchObject({ rereading_emails: 2 });
    expect((await queued(inbox)).map(({ gmailId }) => gmailId)).toEqual(["first"]);
    expect(await readQueueInOrder(inbox)).toEqual(["first", "second"]);
    expect(await calendar(inbox)).toEqual([]);
  });
});
