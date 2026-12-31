import { describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NOW } from "./lib/mailFixtures.helpers";
import { SENIOR_SENTENCES } from "./lib/mailTypes";
import { MINUTE_MS } from "./lib/time";
import { MAILBOX, receive, rows, triageEmail } from "./mailMocks.helpers";
import type { JevSays, MailHousehold } from "./mailMocks.helpers";
import { DELIVERY, PHISHING, clinic, setup, useTriageClock } from "./mailTriage.helpers";
import { addInstance, insertEvent } from "./testing.helpers";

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

const TODAY = "2026-11-18";
const DAY = "Confirmed: Morning pills at 8:05 AM (voice).";
const SECURITY: JevSays = { yes: ["about_account_security"] };
const BILL: JevSays = { yes: ["about_bill"] };
const ACTION: JevSays = { yes: ["needs_action"] };
const PHONE = "718-555-0199";
const PROMOTION = ["CATEGORY_PROMOTIONS"];
const UNSURE: JevSays = { unsure: ["needs_action"] };

async function polledAt(h: MailHousehold, lastPolledAt: number): Promise<void> {
  await h.t.run(async (ctx) => await ctx.db.patch(h.mailboxId, { lastPolledAt }));
}

async function connected(): Promise<MailHousehold> {
  const h = await setup();
  await polledAt(h, NOW);
  return h;
}

async function sendDigest(h: MailHousehold): Promise<{ body: string; notice: string }> {
  const digestId: Id<"digests"> = await h.t.run(
    async (ctx) =>
      await ctx.db.insert("digests", {
        householdId: h.householdId,
        localDate: TODAY,
        status: "pending",
      }),
  );
  await h.t.mutation(internal.digest.complete, { digestId, text: DAY, source: "template" });
  const post = (await rows(h, "chatPosts")).findLast((p) => p.kind === "digest");
  const push = (await rows(h, "notificationOutbox")).findLast((p) => p.kind === "digest");
  return { body: post!.body, notice: push!.body };
}

function section(body: string, title: string): string[] {
  const found = body.split("\n\n").find((block) => block.split("\n")[0] === title);
  return found === undefined ? [] : found.split("\n").slice(1);
}

describe("email in the digest", () => {
  test("each email lands in the section that matches how Sunny sorted it", async () => {
    const h = await connected();
    await triageEmail(h, clinic({ from: "Power Co <bill@power.example>", subject: "Bill" }), BILL);
    await triageEmail(h, clinic({ from: "Bank <a@bank.example>", subject: "Alert 1" }), SECURITY);
    await triageEmail(h, clinic({ from: "Bank <a@bank.example>", subject: "Alert 2" }), SECURITY);
    await triageEmail(h, clinic({ from: "Club <c@club.example>", subject: "Sign" }), ACTION);
    await triageEmail(h, clinic({ from: "Store <s@store.example>", subject: "Card" }), UNSURE);
    await triageEmail(
      h,
      clinic({ from: "Shop <s@shop.example>", subject: "Sale", labels: PROMOTION }),
      {},
    );
    const { body, notice } = await sendDigest(h);
    const needs = section(body, "NEEDS YOU");
    expect(needs).toHaveLength(3);
    expect(needs[0]).toMatch(/^- Club: /);
    expect(needs[1]).toMatch(/^- Power Co: /);
    expect(needs[2]).toBe("- 2 emails about account security: Bank (2)");
    expect(section(body, "SUNNY WAS NOT SURE ABOUT")).toEqual([
      expect.stringMatching(/^- Store: /),
    ]);
    expect(section(body, "TODAY")).toEqual([DAY]);
    expect(section(body, "FILTERED OUT")).toEqual(["- 1 email: Shop"]);
    expect(notice).toBe(`4 emails need you. 1 email to check.\n${DAY}`);
  });

  test("a scam warning keeps Sunny's own line", async () => {
    const h = await connected();
    await triageEmail(h, clinic({ subject: "Grandma help" }), PHISHING);
    const { body } = await sendDigest(h);
    expect(section(body, "NEEDS YOU")[0]).toContain("Sunny thinks this email may be a scam");
  });

  test("the notification names no sender and quotes no email", async () => {
    const h = await connected();
    await triageEmail(h, clinic({ from: "Power Co <bill@power.example>" }), BILL);
    const { notice } = await sendDigest(h);
    expect(notice).toBe(`1 email needs you.\n${DAY}`);
  });

  test("the stored digest text, which the household agent reads, holds no email", async () => {
    const h = await connected();
    await triageEmail(h, clinic({ from: "Power Co <bill@power.example>" }), BILL);
    await sendDigest(h);
    const stored = await h.t.run(async (ctx) => await ctx.db.query("digests").collect());
    expect(stored.map((d) => d.text)).toEqual([DAY]);
  });

  test("two emails with the same sender and subject keep a line each", async () => {
    const h = await connected();
    const bill = { from: "Power Co <bill@power.example>", subject: "Your bill" };
    await triageEmail(h, clinic(bill), BILL);
    await triageEmail(h, clinic(bill), BILL);
    const { body, notice } = await sendDigest(h);
    expect(section(body, "NEEDS YOU")).toHaveLength(2);
    expect(notice).toContain("2 emails need you.");
  });

  test("every email that needs someone is listed, however many there are", async () => {
    const h = await connected();
    for (let i = 0; i < 15; i += 1) await triageEmail(h, clinic(), BILL);
    expect(section((await sendDigest(h)).body, "NEEDS YOU")).toHaveLength(15);
  });

  test("an email with a decision and a new phone number is one entry with both", async () => {
    const h = await connected();
    await h.t.withIdentity({ subject: "pat" }).mutation(api.profile.addEntry, {
      householdId: h.householdId,
      category: "doctor",
      name: "Dr. Patel",
      phone: "718-555-0177",
    });
    await triageEmail(
      h,
      clinic({
        from: "Dr. Patel <office@patel.example>",
        text: `Please call Dr. Patel at ${PHONE} from now on.`,
      }),
      { ...BILL, phones: { [PHONE]: { who: "Dr. Patel", changed: true } } },
    );
    const { body, notice } = await sendDigest(h);
    const needs = section(body, "NEEDS YOU");
    expect(needs).toHaveLength(1);
    expect(needs[0]).toContain("Lakeside Eye Care wrote");
    expect(needs[0]).toContain("gives a phone number for Dr. Patel");
    expect(notice).toContain("1 email needs you.");
  });

  test("a scam that forges the senior's own address is listed", async () => {
    const h = await connected();
    await triageEmail(h, clinic({ from: `Mom <${MAILBOX}>`, verified: false }), PHISHING);
    expect(section((await sendDigest(h)).body, "NEEDS YOU")[0]).toContain("may be a scam");
  });

  test.each([{ state: "failed" as const }, { rule: "unparseable" }])(
    "an email that Sunny could not read needs a look: %j",
    async (fields) => {
      const h = await connected();
      const done = await triageEmail(h, clinic({ labels: PROMOTION }), {});
      await h.t.run(async (ctx) => await ctx.db.patch(done._id, fields));
      expect(section((await sendDigest(h)).body, "NEEDS YOU")[0]).toContain(
        "Sunny could not read this email.",
      );
    },
  );

  test("an email is in one digest only", async () => {
    const h = await connected();
    await triageEmail(h, clinic(), BILL);
    await triageEmail(h, clinic({ labels: PROMOTION }), {});
    vi.setSystemTime(NOW + MINUTE_MS);
    await sendDigest(h);
    vi.setSystemTime(NOW + 2 * MINUTE_MS);
    const { body } = await sendDigest(h);
    expect(section(body, "NEEDS YOU")).toEqual(["No email needs you."]);
    expect(section(body, "FILTERED OUT")).toEqual([]);
  });

  test("an email that Sunny only told the senior about is still listed", async () => {
    const h = await connected();
    await triageEmail(h, clinic({ from: "Pharmacy <rx@pharmacy.example>" }), DELIVERY);
    const { body } = await sendDigest(h);
    expect(section(body, "ALSO FROM EMAIL")).toEqual([
      `- Pharmacy: Sunny told Mom: ${SENIOR_SENTENCES.package_coming}`,
    ]);
  });

  test("an email received before the last digest and sorted after it is in the next one", async () => {
    const h = await connected();
    const itemId = await receive(h, clinic({ from: "Shop <s@shop.example>", labels: PROMOTION }));
    vi.setSystemTime(NOW + MINUTE_MS);
    expect(section((await sendDigest(h)).body, "FILTERED OUT")).toEqual([]);
    vi.setSystemTime(NOW + 2 * MINUTE_MS);
    await h.t.action(internal.mailTriage.triage, { itemId });
    expect(section((await sendDigest(h)).body, "FILTERED OUT")).toEqual(["- 1 email: Shop"]);
  });

  test("email that the senior sent is not listed as filtered out", async () => {
    const h = await connected();
    await triageEmail(h, clinic({ from: `Mom <${MAILBOX}>`, labels: ["SENT"] }), {});
    expect(section((await sendDigest(h)).body, "FILTERED OUT")).toEqual([]);
  });
});

describe("a mailbox that Sunny cannot read", () => {
  test("a disconnected mailbox is said in the digest and in the notification", async () => {
    const h = await connected();
    await h.t.run(async (ctx) => await ctx.db.patch(h.mailboxId, { status: "revoked" }));
    const { body, notice } = await sendDigest(h);
    expect(section(body, "NEEDS YOU")).toEqual([
      "- Sunny cannot read email right now. Reconnect Gmail in Settings.",
    ]);
    expect(notice).toBe(`Sunny is not reading email.\n${DAY}`);
  });

  test("a mailbox not checked for hours says since when", async () => {
    const h = await connected();
    await polledAt(h, NOW - 5 * 60 * MINUTE_MS);
    const { body } = await sendDigest(h);
    expect(section(body, "NEEDS YOU")[0]).toMatch(
      /^- Sunny has not been able to read new email since November 18 at \d+:\d\d [AP]M\.$/,
    );
  });
});

describe("coming up", () => {
  test("lists each event once, at its next time, within the next 60 days", async () => {
    const h = await connected();
    await insertEvent(h.t, h.householdId, {
      title: "Dentist",
      startsOn: "2026-12-14",
      startTime: "15:45",
    });
    await insertEvent(h.t, h.householdId, {
      title: "Art class",
      startsOn: "2026-11-19",
      startTime: "10:00",
      repeatDays: [1, 2, 3, 4, 5, 6, 7],
    });
    await insertEvent(h.t, h.householdId, {
      title: "Past visit",
      startsOn: "2026-11-17",
      startTime: "10:00",
    });
    expect(section((await sendDigest(h)).body, "COMING UP")).toEqual([
      "- Tomorrow, Thursday, November 19 at 10:00 AM: Art class (repeats)",
      "- Monday, December 14 at 3:45 PM: Dentist",
    ]);
  });
});

describe("last night's tasks", () => {
  async function dayText(h: MailHousehold): Promise<string> {
    const digestId = await h.t.run(
      async (ctx) =>
        await ctx.db.insert("digests", {
          householdId: h.householdId,
          localDate: TODAY,
          status: "pending",
        }),
    );
    return (await h.t.query(internal.digest.load, { digestId }))!.template;
  }

  test("a pill due after yesterday's digest is reported, and tonight's is still to come", async () => {
    vi.setSystemTime(Date.parse("2026-11-18T00:00:00Z"));
    const h = await connected();
    await sendDigest(h);
    vi.setSystemTime(NOW);
    await addInstance(h.t, h.householdId, "Bedtime pills", {
      localDate: "2026-11-17",
      scheduledTime: "22:00",
      windowStart: Date.parse("2026-11-18T03:00:00Z"),
      state: "confirmed",
      confirmedAt: Date.parse("2026-11-18T03:12:00Z"),
      confirmedVia: "phone_app",
    });
    await addInstance(h.t, h.householdId, "Morning pills", {
      localDate: "2026-11-17",
      scheduledTime: "08:00",
      windowStart: Date.parse("2026-11-17T13:00:00Z"),
      state: "missed",
    });
    await addInstance(h.t, h.householdId, "Bedtime pills", {
      localDate: TODAY,
      scheduledTime: "22:00",
      windowStart: Date.parse("2026-11-19T03:00:00Z"),
      state: "upcoming",
    });
    expect((await dayText(h)).split("\n")).toEqual([
      "Since the last digest: Bedtime pills at 10:12 PM (phone app).",
      "Still to come today: Bedtime pills (10:00 PM).",
    ]);
  });

  test("a pill taken before the last digest is not reported again", async () => {
    vi.setSystemTime(Date.parse("2026-11-18T00:00:00Z"));
    const h = await connected();
    await sendDigest(h);
    vi.setSystemTime(NOW);
    await addInstance(h.t, h.householdId, "Dinner pills", {
      localDate: "2026-11-17",
      scheduledTime: "18:00",
      windowStart: Date.parse("2026-11-17T23:00:00Z"),
      windowEnd: Date.parse("2026-11-18T02:00:00Z"),
      state: "confirmed",
      confirmedAt: Date.parse("2026-11-17T23:30:00Z"),
      confirmedVia: "phone_app",
    });
    expect(await dayText(h)).not.toContain("Dinner pills");
  });

  test("a pill missed last night is reported as missed", async () => {
    const h = await connected();
    await addInstance(h.t, h.householdId, "Bedtime pills", {
      localDate: "2026-11-17",
      scheduledTime: "22:00",
      windowStart: Date.parse("2026-11-18T03:00:00Z"),
      state: "missed",
    });
    expect(await dayText(h)).toBe("Since the last digest: Bedtime pills (10:00 PM) missed.");
  });
});
