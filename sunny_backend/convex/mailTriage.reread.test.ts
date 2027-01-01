import { describe, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addEventCore, cancelEventCore, updateEventCore } from "./calendar";
import { NOW } from "./lib/mailFixtures.helpers";
import { MINUTE_MS } from "./lib/time";
import { MAILBOX, item, rows } from "./mailMocks.helpers";
import type { MailHousehold } from "./mailMocks.helpers";
import { invite, kinds, poolFinishesEveryJob, setup, useTriageClock } from "./mailTriage.helpers";
import {
  PAST,
  PLATFORM,
  PT_SENDER,
  PT_VISIT,
  THURSDAY,
  UNDATED_CANCELLATION,
  arrive,
  calendar,
  cancels,
  confirms,
  moves,
  openInbox,
  queued,
  read,
  readBefore,
  readQueueInOrder,
  run,
  trust,
  undatedMoveTo,
  useTool,
} from "./mailTrusted.helpers";
import type { Inbox } from "./mailTrusted.helpers";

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

const FRIDAY = { date: "2026-12-18", time: "09:00" };
const line = ({ date, time }: typeof PT_VISIT) => `Physical therapy ${date} ${time}`;

async function lastPost({ h }: Inbox): Promise<string> {
  return (await rows(h, "chatPosts")).at(-1)!.body;
}

function inviteAt({ date, time }: typeof PT_VISIT, sequence: number, method = "REQUEST"): string {
  const start = `${date.replaceAll("-", "")}T${time.replace(":", "")}00`;
  const text = invite([`DTSTART;TZID=America/New_York:${start}`, `SEQUENCE:${sequence}`]);
  return text.replace("METHOD:REQUEST", `METHOD:${method}`);
}

async function addByHand(h: MailHousehold, title: string): Promise<Id<"events">> {
  return await h.t.run(async (ctx) => {
    const fields = { title, onDate: PT_VISIT.date, startTime: PT_VISIT.time };
    return (await addEventCore(ctx, { kind: "agent" }, h.householdId, fields, NOW)).eventId;
  });
}

describe("changes Sunny cannot date", () => {
  test("a move without the old time asks after the confirmation is added", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "confirm", confirms());
    await read(inbox, "move", undatedMoveTo(THURSDAY));
    expect(await trust(inbox, first._id)).toMatchObject({ rereading_emails: 2 });
    expect(await readQueueInOrder(inbox)).toEqual(["confirm", "move"]);
    expect(await calendar(inbox)).toEqual([line(PT_VISIT)]);
    expect(await lastPost(inbox)).toContain(
      "The email says an appointment moved to Thursday, December 17 at 2:15 PM, but Sunny could not read which one.",
    );
  });

  test("a cancellation without a date asks after the confirmation is added", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "confirm", confirms());
    await read(inbox, "cancel", UNDATED_CANCELLATION);
    await trust(inbox, first._id);
    expect(await readQueueInOrder(inbox)).toEqual(["confirm", "cancel"]);
    expect(await lastPost(inbox)).toContain(
      "The email says an appointment was cancelled, but Sunny could not read which one.",
    );
  });

  test("a calendar cancellation with no date in its text takes the event off", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "confirm", confirms());
    await read(inbox, "cancel", UNDATED_CANCELLATION, { ics: inviteAt(PT_VISIT, 1, "CANCEL") });
    await trust(inbox, first._id);
    expect(await readQueueInOrder(inbox)).toEqual(["confirm", "cancel"]);
    expect(await calendar(inbox)).toEqual([]);
  });
});

describe("a re-read that finds nothing to do", () => {
  test.each([
    ["a visit that is over", confirms(PAST)],
    ["a bill", { yes: ["about_bill" as const] }],
  ])("about %s keeps the first reading and posts nothing", async (_, says) => {
    const inbox = openInbox(await setup());
    const first = await readBefore(inbox, "first", says, "suspicious");
    expect(await trust(inbox, first._id)).toMatchObject({ rereading_emails: 1 });
    expect(await readQueueInOrder(inbox)).toEqual(["first"]);
    const { verdict, rule, effects, escalatedAt, settledAt } = first;
    const after = await item(inbox.h, first._id);
    expect(after).toMatchObject({
      state: "done",
      verdict,
      rule,
      effects,
      escalatedAt,
      settledAt,
    });
    expect(after.reading).not.toBeUndefined();
    expect(await rows(inbox.h, "chatPosts")).toEqual([]);
    expect(await rows(inbox.h, "notificationOutbox")).toEqual([]);
  });

  test("is left out when the stored reading already says that the visit is over", async () => {
    const inbox = openInbox(await setup());
    const past = await read(inbox, "past", confirms(PAST));
    expect(await trust(inbox, past._id)).toMatchObject({ rereading_emails: 0 });
  });
});

async function parse(inbox: Inbox, id: string, itemId: Id<"mailItems">, attempt: number) {
  const { receivedAt } = inbox.written.get(id)!.email;
  const header = { sender: PT_SENDER, subject: id, receivedAt, icsKey: null };
  return await inbox.h.t.mutation(internal.mailTriage.recordParsed, { itemId, attempt, ...header });
}

describe("mail that arrives while the earlier emails are read again", () => {
  async function confirmedTwice() {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "confirm A", confirms());
    await read(inbox, "confirm B", confirms(THURSDAY));
    return { inbox, first };
  }

  test("a cancellation waits for the confirmation it refers to", async () => {
    const { inbox, first } = await confirmedTwice();
    await trust(inbox, first._id);
    const live = await read(inbox, "cancel B", cancels(THURSDAY));
    expect(live).toMatchObject({ state: "waiting" });
    expect(await readQueueInOrder(inbox)).toEqual(["confirm A", "confirm B", "cancel B"]);
    expect(await calendar(inbox)).toEqual([line(PT_VISIT)]);
  });

  test("a move waits too", async () => {
    const { inbox, first } = await confirmedTwice();
    await trust(inbox, first._id);
    await read(inbox, "move B", moves(THURSDAY, FRIDAY));
    await readQueueInOrder(inbox);
    expect(await calendar(inbox)).toEqual([line(PT_VISIT), line(FRIDAY)]);
  });

  test("an email already claimed when the sender is trusted waits", async () => {
    const { inbox, first } = await confirmedTwice();
    const live = await arrive(inbox, "cancel B", cancels(THURSDAY));
    const { attempt } = (await inbox.h.t.mutation(internal.mailTriage.claimItem, {
      itemId: live,
    })) as { attempt: number };
    await trust(inbox, first._id);
    expect(await parse(inbox, "cancel B", live, attempt)).toBeNull();
    expect(await readQueueInOrder(inbox)).toEqual(["confirm A", "confirm B", "cancel B"]);
    expect(await calendar(inbox)).toEqual([line(PT_VISIT)]);
  });

  test.each([["before its turn starts"], ["while it is being read"]])(
    "an older confirmation still unread goes before the cancellation, %s",
    async (when) => {
      const inbox = openInbox(await setup());
      const confirmId = await arrive(inbox, "confirm", confirms());
      const cancel = await read(inbox, "cancel", cancels());
      await trust(inbox, cancel._id);
      const reading = when === "while it is being read";
      if (reading) await inbox.h.t.mutation(internal.mailTriage.claimItem, { itemId: cancel._id });
      const { attempt } = await item(inbox.h, cancel._id);
      expect((await run(inbox, confirmId)).state).toBe("done");
      expect(await calendar(inbox)).toEqual([line(PT_VISIT)]);
      const [row] = await rows(inbox.h, "trustedSenders");
      expect(row!.rereadQueue).toEqual([cancel._id]);
      if (reading) {
        expect(await parse(inbox, "cancel", cancel._id, attempt)).toMatchObject({ trusted: true });
        await inbox.h.t.mutation(internal.mailTriage.releaseClaim, {
          itemId: cancel._id,
          attempt,
          held: false,
          unavailable: null,
        });
      }
      expect(await readQueueInOrder(inbox)).toEqual(["cancel"]);
      expect(await calendar(inbox)).toEqual([]);
    },
  );

  test("the sweeper leaves waiting emails alone and they keep all their attempts", async () => {
    const { inbox, first } = await confirmedTwice();
    await trust(inbox, first._id);
    const live = await read(inbox, "cancel B", cancels(THURSDAY));
    poolFinishesEveryJob();
    vi.setSystemTime(NOW + 60 * MINUTE_MS);
    expect(await inbox.h.t.mutation(internal.mailTriage.sweepStuck, {})).toBe(1);
    expect((await queued(inbox)).map(({ gmailId }) => gmailId)).toEqual(["confirm A"]);
    await run(inbox, first._id);
    await run(inbox, (await queued(inbox))[0]!._id);
    const reached = await item(inbox.h, live._id);
    expect(reached).toMatchObject({ state: "queued", heldClaims: reached.attempt });
    expect(reached.jobId).not.toBe(live.jobId);
  });

  test("withdrawn trust lets the waiting emails go on as from any sender", async () => {
    const { inbox, first } = await confirmedTwice();
    const { trusted_sender_id } = await trust(inbox, first._id);
    const live = await read(inbox, "cancel B", cancels(THURSDAY));
    await useTool(inbox.h, "untrust_sender", { trusted_sender_id });
    expect((await item(inbox.h, first._id)).state).toBe("done");
    expect(await readQueueInOrder(inbox)).toEqual(["cancel B"]);
    expect((await item(inbox.h, live._id)).effects?.[0]).toMatchObject({ kind: "escalated" });
  });
});

describe("a visit a caregiver took off or moved", () => {
  async function confirmedByHand() {
    const inbox = openInbox(await setup());
    const eventId = await addByHand(inbox.h, "Physical therapy");
    const first = await readBefore(inbox, "confirm", confirms(), "needs_decision");
    return { inbox, eventId, first };
  }

  test("is not added again when it was taken off", async () => {
    const { inbox, eventId, first } = await confirmedByHand();
    const { h } = inbox;
    await h.t.run(
      async (ctx) => await cancelEventCore(ctx, { kind: "agent" }, h.householdId, eventId, NOW),
    );
    await trust(inbox, first._id);
    await readQueueInOrder(inbox);
    expect(await calendar(inbox)).toEqual([]);
    expect((await item(h, first._id)).rule).toBe("new-changed-before");
    expect(await lastPost(inbox)).toContain("was taken off");
  });

  test("is not added again when it was moved", async () => {
    const { inbox, eventId, first } = await confirmedByHand();
    const { h } = inbox;
    const changes = { onDate: FRIDAY.date, startTime: FRIDAY.time };
    await h.t.run(
      async (ctx) =>
        await updateEventCore(ctx, { kind: "agent" }, h.householdId, eventId, changes, NOW),
    );
    await trust(inbox, first._id);
    await readQueueInOrder(inbox);
    expect(await calendar(inbox)).toEqual([line(FRIDAY)]);
    expect(await lastPost(inbox)).toContain("is now on Friday, December 18 at 9:00 AM");
  });

  test("is asked about when an earlier email of the sender had added it", async () => {
    const inbox = openInbox(await setup());
    const { h } = inbox;
    const first = await read(inbox, "confirm", confirms());
    await trust(inbox, first._id);
    await readQueueInOrder(inbox);
    const [event] = await rows(h, "events");
    await h.t.run(
      async (ctx) => await cancelEventCore(ctx, { kind: "agent" }, h.householdId, event!._id, NOW),
    );
    const reminder = await readBefore(inbox, "reminder", confirms(), "suspicious");
    await trust(inbox, reminder._id);
    await readQueueInOrder(inbox);
    expect(await calendar(inbox)).toEqual([]);
    expect((await item(h, reminder._id)).rule).toBe("new-changed-before");
  });

  test("is not added again from a confirmation older than the sender's cancellation", async () => {
    const inbox = openInbox(await setup());
    const { h } = inbox;
    await trust(inbox, (await read(inbox, "past", confirms(PAST)))._id);
    await readQueueInOrder(inbox);
    const lunch = await addByHand(h, "Lunch");
    const confirmation = await read(inbox, "confirm", confirms());
    expect(confirmation.rule).toBe("new-conflict");
    await h.t.run(
      async (ctx) => await cancelEventCore(ctx, { kind: "agent" }, h.householdId, lunch, NOW),
    );
    await addByHand(h, "Physical therapy");
    expect((await read(inbox, "cancel", cancels())).rule).toBe("cancel-remove");
    await trust(inbox, confirmation._id);
    expect(await readQueueInOrder(inbox)).toContain("confirm");
    expect(await calendar(inbox)).toEqual([]);
    expect((await item(h, confirmation._id)).rule).toBe("new-changed-before");
  });

  test("is added again when the sender itself had cancelled it", async () => {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "confirm", confirms());
    await read(inbox, "cancel", cancels());
    await read(inbox, "confirm again", confirms());
    await trust(inbox, first._id);
    await readQueueInOrder(inbox);
    expect(await calendar(inbox)).toEqual([line(PT_VISIT)]);
  });
});

describe("a mailbox that is disconnected during the re-read", () => {
  test("puts the emails back as they were, and trusting again reads them", async () => {
    const inbox = openInbox(await setup());
    const { h } = inbox;
    const first = await read(inbox, "first", confirms());
    const second = await read(inbox, "second", confirms(THURSDAY));
    await trust(inbox, first._id);
    const mailbox = (await h.t.run(async (ctx) => await ctx.db.get(h.mailboxId)))!;
    await h.t.run(async (ctx) => await ctx.db.delete(h.mailboxId));
    expect(await readQueueInOrder(inbox)).toEqual(["first", "second"]);
    for (const before of [first, second]) {
      expect(await item(h, before._id)).toMatchObject({ state: "done", effects: before.effects });
    }
    expect(await trust(inbox, first._id)).toMatchObject({ rereading_emails: 0 });
    const { _id, _creationTime, ...fields } = mailbox;
    expect(fields.accountEmail).toBe(MAILBOX);
    await h.t.run(async (ctx) => await ctx.db.insert("mailboxes", fields));
    expect(await trust(inbox, first._id)).toMatchObject({
      already_trusted: true,
      rereading_emails: 2,
    });
    expect(await trust(inbox, first._id)).toMatchObject({ rereading_emails: 2 });
    await readQueueInOrder(inbox);
    expect(await calendar(inbox)).toEqual([line(PT_VISIT), line(THURSDAY)]);
  });
});

describe("an invitation the sender cancelled", () => {
  async function invited() {
    const inbox = openInbox(await setup());
    const first = await read(inbox, "past", confirms(PAST));
    await trust(inbox, first._id);
    await read(inbox, "invite", confirms(), { ics: inviteAt(PT_VISIT, 0) });
    expect(await calendar(inbox)).toEqual([line(PT_VISIT)]);
    return inbox;
  }

  test.each([
    ["the same", PT_VISIT],
    ["another", THURSDAY],
  ])("and booked again at %s time with a higher SEQUENCE is added again", async (_, slot) => {
    const inbox = await invited();
    await read(inbox, "cancel", cancels(), { ics: inviteAt(PT_VISIT, 1, "CANCEL") });
    expect(await calendar(inbox)).toEqual([]);
    await read(inbox, "older", confirms(), { ics: inviteAt(PT_VISIT, 0) });
    await read(inbox, "equal", confirms(), { ics: inviteAt(PT_VISIT, 1) });
    expect(await calendar(inbox)).toEqual([]);
    const again = await read(inbox, "again", confirms(slot), { ics: inviteAt(slot, 2) });
    expect(kinds(again.effects ?? [])).toEqual(["event_added", "told_caregivers"]);
    expect(await calendar(inbox)).toEqual([line(slot)]);
  });

  test("by plain text can be booked again too", async () => {
    const inbox = await invited();
    await read(inbox, "cancel", cancels());
    await read(inbox, "again", confirms(), { ics: inviteAt(PT_VISIT, 1) });
    expect(await calendar(inbox)).toEqual([line(PT_VISIT)]);
  });

  test("and put back by a caregiver is moved by a later invitation, not added twice", async () => {
    const inbox = await invited();
    await read(inbox, "cancel", cancels(), { ics: inviteAt(PT_VISIT, 1, "CANCEL") });
    const [event] = await rows(inbox.h, "events");
    await inbox.h.t.run(async (ctx) => await ctx.db.patch(event!._id, { deletedAt: undefined }));
    await read(inbox, "again", confirms(THURSDAY), { ics: inviteAt(THURSDAY, 2) });
    expect(await calendar(inbox)).toEqual([line(THURSDAY)]);
  });

  test("is recorded on the event and its link", async () => {
    const inbox = await invited();
    const cancel = await read(inbox, "cancel", cancels(), {
      ics: inviteAt(PT_VISIT, 3, "CANCEL"),
    });
    const [event] = await rows(inbox.h, "events");
    expect(event).toMatchObject({
      deletedAt: expect.any(Number),
      cancelledByMail: cancel._id,
    });
    expect(await rows(inbox.h, "mailEventLinks")).toMatchObject([{ sequence: 3 }]);
    const again = await read(inbox, "again", confirms(), { ics: inviteAt(PT_VISIT, 4) });
    const [, added] = await rows(inbox.h, "events");
    expect(added).not.toHaveProperty("cancelledByMail");
    expect(await rows(inbox.h, "mailEventLinks")).toMatchObject([
      { eventId: added!._id, mailItemId: again._id, sequence: 4 },
    ]);
  });

  test("stays off when a caregiver put it back and then took it off", async () => {
    const inbox = await invited();
    const { h } = inbox;
    await read(inbox, "cancel", cancels(), { ics: inviteAt(PT_VISIT, 1, "CANCEL") });
    const [event] = await rows(h, "events");
    await h.t.run(async (ctx) => {
      await ctx.db.patch(event!._id, { deletedAt: undefined });
      await cancelEventCore(ctx, { kind: "agent" }, h.householdId, event!._id, NOW);
    });
    await read(inbox, "again", confirms(), { ics: inviteAt(PT_VISIT, 2) });
    expect(await calendar(inbox)).toEqual([]);
  });

  test("stays off when a caregiver took it off", async () => {
    const inbox = await invited();
    const { h } = inbox;
    const [event] = await rows(h, "events");
    await h.t.run(
      async (ctx) => await cancelEventCore(ctx, { kind: "agent" }, h.householdId, event!._id, NOW),
    );
    await read(inbox, "again", confirms(), { ics: inviteAt(PT_VISIT, 2) });
    expect(await calendar(inbox)).toEqual([]);
  });
});

test("nine emails from before this feature: six visits are added, three past ones stay quiet", async () => {
  const visits = [3, 8, 10, 15, 17, 22].map((day) => ({
    date: `2026-12-${String(day).padStart(2, "0")}`,
    time: "17:00",
  }));
  const fileFor = (date: string) => `https://app.${PLATFORM}/visits/${date}/v1.ics?token=abc`;
  const inbox = openInbox(await setup(), async (url) => {
    const date = /visits\/([\d-]+)\//.exec(url)![1]!.replaceAll("-", "");
    const lines = [
      `DTSTART;TZID=America/New_York:${date}T170000`,
      "LOCATION:12 Canal Street\\, Suite 4",
    ];
    return new Response(invite(lines, date));
  });
  const html = (date: string) => `<p>Booked.</p><a href="${fileFor(date)}">Add to calendar</a>`;
  for (const [i, visit] of visits.entries()) {
    await readBefore(
      inbox,
      `confirm ${visit.date}`,
      confirms(visit),
      i % 2 === 0 ? "suspicious" : "needs_decision",
      { html: html(visit.date) },
    );
  }
  await readBefore(inbox, "reminder 1", confirms(PAST), "suspicious");
  await readBefore(inbox, "reminder 2", confirms({ ...PAST, date: "2026-11-12" }), "suspicious");
  const last = await readBefore(inbox, "cancelled", cancels(PAST), "needs_decision");

  expect(await trust(inbox, last._id)).toMatchObject({ rereading_emails: 9 });
  expect(await readQueueInOrder(inbox)).toHaveLength(9);

  const added = await rows(inbox.h, "events");
  expect(added.map(({ startsOn }) => startsOn).sort()).toEqual(visits.map(({ date }) => date));
  for (const event of added) {
    expect(event).toMatchObject({
      title: "Physical therapy",
      startTime: "17:00",
      durationMinutes: 30,
      place: "12 Canal Street, Suite 4",
    });
  }
  expect(await rows(inbox.h, "chatPosts")).toHaveLength(6);
  expect(await item(inbox.h, last._id)).toMatchObject({
    verdict: "needs_decision",
    escalatedAt: last.escalatedAt,
  });
  expect(await trust(inbox, last._id)).toMatchObject({
    already_trusted: true,
    rereading_emails: 0,
  });
  expect(await queued(inbox)).toEqual([]);
  expect(await rows(inbox.h, "events")).toHaveLength(6);
});
