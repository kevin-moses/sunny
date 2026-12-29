import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  DUPLICATE_SCAN,
  MAX_DETAILS,
  MAX_ENTRIES,
  MAX_FACT,
  MAX_GUIDANCE,
  MAX_MESSAGE,
  MAX_NAME,
  MAX_TOPIC,
  MAX_TOPICS,
  MAX_VERIFIED_FACTS,
  UNVERIFIED_SHOWN,
} from "./profile";
import type { EntryChanges } from "./profile";
import { requireCaregiverReader } from "./lib/access";
import { createFamilyHousehold, createHousehold, makeBackend } from "./testing.helpers";
import type { TestConvex } from "./testing.helpers";

const NOW = Date.parse("2027-03-10T15:00:00Z");
const AGENT_KEY = "profile-test-agent-key";

type Caller = ReturnType<TestConvex["withIdentity"]>;

interface World {
  t: TestConvex;
  householdId: Id<"households">;
  otherHouseholdId: Id<"households">;
  pat: Caller;
  max: Caller;
  val: Caller;
  phone: Caller;
  outsider: Caller;
}

let savedKey: string | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  savedKey = process.env.SUNNY_AGENT_KEY;
  process.env.SUNNY_AGENT_KEY = AGENT_KEY;
});

afterEach(() => {
  vi.useRealTimers();
  if (savedKey === undefined) delete process.env.SUNNY_AGENT_KEY;
  else process.env.SUNNY_AGENT_KEY = savedKey;
});

async function setup(): Promise<World> {
  const t = makeBackend();
  const householdId = await createFamilyHousehold(t);
  const otherHouseholdId = await createHousehold(t, { subject: "outsider", seniorName: "Ruth" });
  await t.run(async (ctx) => {
    const member = await ctx.db
      .query("householdMembers")
      .withIndex("by_household_user", (q) => q.eq("householdId", householdId).eq("userId", "max"))
      .unique();
    await ctx.db.patch(member!._id, { displayName: "Max" });
  });
  return {
    t,
    householdId,
    otherHouseholdId,
    pat: t.withIdentity({ subject: "pat" }),
    max: t.withIdentity({ subject: "max" }),
    val: t.withIdentity({ subject: "val" }),
    phone: t.withIdentity({ subject: "phone", sunny_kind: "device" }),
    outsider: t.withIdentity({ subject: "outsider" }),
  };
}

async function auditRows(w: World, entity: string): Promise<Doc<"auditLog">[]> {
  return await w.t.run(async (ctx) =>
    (
      await ctx.db
        .query("auditLog")
        .withIndex("by_household", (q) => q.eq("householdId", w.householdId))
        .collect()
    ).filter((r) => r.entity === entity),
  );
}

async function insertFact(
  w: World,
  fact: string,
  fields: Partial<Doc<"agentMemory">> = {},
): Promise<Id<"agentMemory">> {
  return await w.t.run(
    async (ctx) =>
      await ctx.db.insert("agentMemory", {
        householdId: w.householdId,
        fact,
        source: "senior",
        ...fields,
      }),
  );
}

async function agentContext(w: World) {
  return await w.t.query(api.agent.getContext, {
    agentKey: AGENT_KEY,
    householdId: w.householdId,
    now: NOW,
  });
}

async function countRows(
  w: World,
  table: "lifeProfileEntries" | "sensitiveTopics" | "agentMemory" | "familyMessages",
): Promise<number> {
  return await w.t.run(
    async (ctx) =>
      (
        await ctx.db
          .query(table)
          .withIndex("by_household", (q) => q.eq("householdId", w.householdId))
          .collect()
      ).length,
  );
}

describe("requireCaregiverReader", () => {
  test("accepts every caregiver role and refuses devices, outsiders and signed-out callers", async () => {
    const w = await setup();
    const check = (caller: Caller | TestConvex) =>
      caller.run(async (ctx) => (await requireCaregiverReader(ctx, w.householdId)).role);
    expect(await check(w.pat)).toBe("primary");
    expect(await check(w.max)).toBe("member");
    expect(await check(w.val)).toBe("viewer");
    await expect(check(w.phone)).rejects.toMatchObject({ data: { code: "forbidden" } });
    await expect(check(w.outsider)).rejects.toMatchObject({ data: { code: "forbidden" } });
    await expect(check(w.t)).rejects.toMatchObject({ data: { code: "unauthenticated" } });
  });

  test("refuses the device claim even on a user who is also a member", async () => {
    const w = await setup();
    const claimed = w.t.withIdentity({ subject: "pat", sunny_kind: "device" });
    await expect(
      claimed.run(async (ctx) => await requireCaregiverReader(ctx, w.householdId)),
    ).rejects.toMatchObject({ data: { code: "forbidden" } });
  });

  test("refuses a member who has a devices row but no device claim, for reads and writes", async () => {
    const w = await setup();
    await w.t.run(async (ctx) => {
      await ctx.db.insert("devices", {
        householdId: w.householdId,
        userId: "max",
        kind: "senior_phone",
      });
    });
    for (const fn of [
      api.profile.listEntries,
      api.profile.listTopics,
      api.profile.listMemory,
      api.profile.listMessages,
    ]) {
      await expect(w.max.query(fn, { householdId: w.householdId })).rejects.toMatchObject({
        data: { code: "forbidden" },
      });
    }
    await expect(
      w.max.mutation(api.profile.addFact, { householdId: w.householdId, fact: "Likes tea" }),
    ).rejects.toMatchObject({ data: { code: "forbidden" } });
  });
});

describe("access", () => {
  test.each([
    ["listEntries", api.profile.listEntries],
    ["listTopics", api.profile.listTopics],
    ["listMemory", api.profile.listMemory],
    ["listMessages", api.profile.listMessages],
  ] as const)("%s is readable by every caregiver role but not the device", async (_name, fn) => {
    const w = await setup();
    for (const caller of [w.pat, w.max, w.val]) {
      await expect(caller.query(fn, { householdId: w.householdId })).resolves.toBeDefined();
    }
    await expect(w.phone.query(fn, { householdId: w.householdId })).rejects.toMatchObject({
      data: { code: "forbidden" },
    });
  });

  test.each([
    ["listEntries", api.profile.listEntries],
    ["listTopics", api.profile.listTopics],
    ["listMemory", api.profile.listMemory],
    ["listMessages", api.profile.listMessages],
  ] as const)("%s refuses outsiders and signed-out callers", async (_name, fn) => {
    const w = await setup();
    await expect(w.outsider.query(fn, { householdId: w.householdId })).rejects.toMatchObject({
      data: { code: "forbidden" },
    });
    await expect(w.t.query(fn, { householdId: w.householdId })).rejects.toMatchObject({
      data: { code: "unauthenticated" },
    });
  });

  const writes: Array<[string, (w: World, caller: Caller) => Promise<unknown>]> = [
    [
      "addEntry",
      (w, c) =>
        c.mutation(api.profile.addEntry, {
          householdId: w.householdId,
          category: "person",
          name: "Sarah",
        }),
    ],
    [
      "updateEntry",
      async (w, c) => {
        const { id } = await w.pat.mutation(api.profile.addEntry, {
          householdId: w.householdId,
          category: "place",
          name: "Library",
        });
        return c.mutation(api.profile.updateEntry, {
          householdId: w.householdId,
          entryId: id,
          name: "Town library",
        });
      },
    ],
    [
      "removeEntry",
      async (w, c) => {
        const { id } = await w.pat.mutation(api.profile.addEntry, {
          householdId: w.householdId,
          category: "place",
          name: "Park",
        });
        return c.mutation(api.profile.removeEntry, { householdId: w.householdId, entryId: id });
      },
    ],
    [
      "addTopic",
      (w, c) =>
        c.mutation(api.profile.addTopic, {
          householdId: w.householdId,
          topic: "money",
          guidance: "Say it is taken care of.",
        }),
    ],
    [
      "updateTopic",
      async (w, c) => {
        const { id } = await w.pat.mutation(api.profile.addTopic, {
          householdId: w.householdId,
          topic: "driving",
          guidance: "Say the car is at the shop.",
        });
        return c.mutation(api.profile.updateTopic, {
          householdId: w.householdId,
          topicId: id,
          guidance: "Say Sarah drives today.",
        });
      },
    ],
    [
      "removeTopic",
      async (w, c) => {
        const { id } = await w.pat.mutation(api.profile.addTopic, {
          householdId: w.householdId,
          topic: "moving",
          guidance: "Change the subject.",
        });
        return c.mutation(api.profile.removeTopic, { householdId: w.householdId, topicId: id });
      },
    ],
    [
      "addFact",
      (w, c) => c.mutation(api.profile.addFact, { householdId: w.householdId, fact: "Likes tea" }),
    ],
    [
      "verifyFact",
      async (w, c) =>
        c.mutation(api.profile.verifyFact, {
          householdId: w.householdId,
          factId: await insertFact(w, "Went to the market"),
        }),
    ],
    [
      "correctFact",
      async (w, c) =>
        c.mutation(api.profile.correctFact, {
          householdId: w.householdId,
          factId: await insertFact(w, "Went to the markt"),
          fact: "Went to the market",
        }),
    ],
    [
      "removeFact",
      async (w, c) =>
        c.mutation(api.profile.removeFact, {
          householdId: w.householdId,
          factId: await insertFact(w, "Likes rain"),
        }),
    ],
    [
      "sendMessage",
      (w, c) => c.mutation(api.profile.sendMessage, { householdId: w.householdId, body: "Hi Mom" }),
    ],
  ];

  test.each(writes)("%s works for the primary and a member", async (_name, write) => {
    const w = await setup();
    await expect(write(w, w.pat)).resolves.not.toThrow();
    const w2 = await setup();
    await expect(write(w2, w2.max)).resolves.not.toThrow();
  });

  test.each(writes)(
    "%s refuses the viewer, the device, an outsider and a signed-out caller",
    async (_name, write) => {
      const w = await setup();
      for (const caller of [w.val, w.phone, w.outsider]) {
        await expect(write(w, caller)).rejects.toMatchObject({ data: { code: "forbidden" } });
      }
      await expect(write(w, w.t as unknown as Caller)).rejects.toMatchObject({
        data: { code: "unauthenticated" },
      });
    },
  );
});

describe("household isolation", () => {
  test("a caregiver of another household cannot reach rows through their own household", async () => {
    const w = await setup();
    const { id: entryId } = await w.pat.mutation(api.profile.addEntry, {
      householdId: w.householdId,
      category: "person",
      name: "Sarah",
    });
    const { id: topicId } = await w.pat.mutation(api.profile.addTopic, {
      householdId: w.householdId,
      topic: "her husband",
      guidance: "Be gentle.",
    });
    const factId = await insertFact(w, "Has a cat");
    const other = w.otherHouseholdId;
    const attempts = [
      w.outsider.mutation(api.profile.updateEntry, { householdId: other, entryId, name: "X" }),
      w.outsider.mutation(api.profile.removeEntry, { householdId: other, entryId }),
      w.outsider.mutation(api.profile.updateTopic, { householdId: other, topicId, topic: "X" }),
      w.outsider.mutation(api.profile.removeTopic, { householdId: other, topicId }),
      w.outsider.mutation(api.profile.verifyFact, { householdId: other, factId }),
      w.outsider.mutation(api.profile.correctFact, { householdId: other, factId, fact: "X" }),
      w.outsider.mutation(api.profile.removeFact, { householdId: other, factId }),
    ];
    for (const attempt of attempts) {
      await expect(attempt).rejects.toMatchObject({ data: { code: "not_found" } });
    }
    expect(await countRows(w, "lifeProfileEntries")).toBe(1);
    expect(await countRows(w, "sensitiveTopics")).toBe(1);
    expect(await countRows(w, "agentMemory")).toBe(1);
  });

  test("lists return only the caller's household", async () => {
    const w = await setup();
    await w.pat.mutation(api.profile.addEntry, {
      householdId: w.householdId,
      category: "person",
      name: "Sarah",
    });
    await w.pat.mutation(api.profile.sendMessage, { householdId: w.householdId, body: "Hi" });
    const other = { householdId: w.otherHouseholdId };
    expect(await w.outsider.query(api.profile.listEntries, other)).toEqual([]);
    expect(await w.outsider.query(api.profile.listMessages, other)).toEqual([]);
  });
});

const ALWAYS = { show: "always" as const };

const PIN = { from: "2027-03-10", to: null };

const OFF_WALL = { phone: null, wall: null, nowPin: null };

describe("life profile entries", () => {
  test("add cleans the text, lists in the agent's order and audits", async () => {
    const w = await setup();
    const add = (category: Doc<"lifeProfileEntries">["category"], name: string, details?: string) =>
      w.pat.mutation(api.profile.addEntry, { householdId: w.householdId, category, name, details });
    await add("place", "Corner  bakery");
    const sarah = await add("person", "  Sarah ", "  Daughter,\nlives in Boston  ");
    await add("person", "ben", "   ");
    expect(sarah).toEqual({ id: sarah.id, created: true, same: true, confirmed: false });
    const list = await w.val.query(api.profile.listEntries, { householdId: w.householdId });
    expect(list).toEqual([
      { id: expect.any(String), category: "person", name: "ben", details: null, ...OFF_WALL },
      {
        id: sarah.id,
        category: "person",
        name: "Sarah",
        details: "Daughter, lives in Boston",
        ...OFF_WALL,
      },
      {
        id: expect.any(String),
        category: "place",
        name: "Corner bakery",
        details: null,
        ...OFF_WALL,
      },
    ]);
    const rows = await auditRows(w, "lifeProfileEntry");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({
      action: "insert",
      actorKind: "caregiver",
      actorUserId: "pat",
      entityId: sarah.id,
      detail: { category: "person", name: "Sarah" },
    });
    const context = await agentContext(w);
    expect(context.lifeProfile.map((e) => e.name).sort()).toEqual(list.map((e) => e.name).sort());
    expect(context.lifeProfile).toContainEqual({
      category: "person",
      name: "Sarah",
      details: "Daughter, lives in Boston",
    });
  });

  test("phone, wall and pin are stored, listed and audited, and null clears them", async () => {
    const w = await setup();
    const { householdId } = w;
    const { id: entryId } = await w.pat.mutation(api.profile.addEntry, {
      householdId,
      category: "person",
      name: "Sarah",
      phone: " 718-555-0142 ",
      wall: { show: "until", date: "2027-03-12" },
      nowPin: { from: "2027-03-10", to: null },
    });
    const listed = async () => (await w.pat.query(api.profile.listEntries, { householdId }))[0]!;
    const shown = {
      phone: "718-555-0142",
      wall: { show: "until", date: "2027-03-12" },
      nowPin: { from: "2027-03-10", to: null },
    };
    expect(await listed()).toMatchObject(shown);
    const update = (changes: Omit<EntryChanges, "category">) =>
      w.pat.mutation(api.profile.updateEntry, { householdId, entryId, ...changes });
    await update({ details: "Daughter" });
    expect(await listed()).toMatchObject(shown);
    await update({ phone: null });
    expect(await listed()).toMatchObject(OFF_WALL);
    const details = (await auditRows(w, "lifeProfileEntry")).map((row) => row.detail);
    expect(details).toContainEqual(expect.objectContaining(shown));
    expect(details).toContainEqual(
      expect.objectContaining({
        ...OFF_WALL,
        previous: expect.objectContaining(shown),
      }),
    );
  });

  test("a phone removed together with a wall setting leaves a note on the wall", async () => {
    const w = await setup();
    const { householdId } = w;
    const { id: entryId } = await w.pat.mutation(api.profile.addEntry, {
      householdId,
      category: "person",
      name: "Sarah",
      phone: "718-555-0142",
      wall: { show: "always" },
    });
    const update = (changes: Omit<EntryChanges, "category">) =>
      w.pat.mutation(api.profile.updateEntry, { householdId, entryId, ...changes });
    const listed = async () => (await w.pat.query(api.profile.listEntries, { householdId }))[0]!;
    await update({ phone: null, wall: ALWAYS });
    expect(await listed()).toMatchObject({ phone: null, wall: ALWAYS });
    await update({ phone: null });
    expect(await listed()).toMatchObject({ phone: null, wall: ALWAYS });
  });

  test("taking a pinned number off the wall removes the pin", async () => {
    const w = await setup();
    const { householdId } = w;
    const { id: entryId } = await w.pat.mutation(api.profile.addEntry, {
      householdId,
      category: "person",
      name: "Sarah",
      phone: "718-555-0142",
      wall: { show: "always" },
      nowPin: { from: "2027-03-10", to: null },
    });
    await w.pat.mutation(api.profile.updateEntry, { householdId, entryId, wall: null });
    const [entry] = await w.pat.query(api.profile.listEntries, { householdId });
    expect(entry).toMatchObject({ phone: "718-555-0142", wall: null, nowPin: null });
  });

  test.each([
    ["letters in a phone", { phone: "ask Sarah" }, "digits"],
    ["a date that does not exist", { wall: { show: "on" as const, date: "2027-02-30" } }, "real"],
    ["a pin without a phone", { wall: ALWAYS, nowPin: PIN }, "Only a phone number"],
    ["a pin off the wall", { phone: "911", nowPin: PIN }, "Only a phone number"],
  ])("refuses %s and stores nothing", async (_, fields, message) => {
    const w = await setup();
    const { householdId } = w;
    await expect(
      w.pat.mutation(api.profile.addEntry, {
        householdId,
        category: "other",
        name: "Sarah",
        ...fields,
      }),
    ).rejects.toThrow(message);
    expect(await w.pat.query(api.profile.listEntries, { householdId })).toEqual([]);
  });

  test("list sorts names case-insensitively within a category", async () => {
    const w = await setup();
    for (const name of ["Zoe", "adam", "Bea"]) {
      await w.pat.mutation(api.profile.addEntry, {
        householdId: w.householdId,
        category: "person",
        name,
      });
    }
    const list = await w.pat.query(api.profile.listEntries, { householdId: w.householdId });
    expect(list.map((e) => e.name)).toEqual(["adam", "Bea", "Zoe"]);
  });

  test("adding the same entry again returns it, saying whether the stored text is the same", async () => {
    const w = await setup();
    const args = {
      householdId: w.householdId,
      category: "person" as const,
      name: "Sarah",
      details: "Daughter",
    };
    const first = await w.pat.mutation(api.profile.addEntry, args);
    const same = await w.max.mutation(api.profile.addEntry, { ...args, details: " Daughter " });
    expect(same).toEqual({ id: first.id, created: false, same: true, confirmed: false });
    const differs = await w.max.mutation(api.profile.addEntry, {
      ...args,
      name: " sarah ",
      details: "Different details",
    });
    expect(differs).toEqual({ id: first.id, created: false, same: false, confirmed: false });
    const noDetails = await w.max.mutation(api.profile.addEntry, { ...args, details: undefined });
    expect(noDetails.same).toBe(true);
    const blankDetails = await w.max.mutation(api.profile.addEntry, { ...args, details: " " });
    expect(blankDetails.same).toBe(false);
    const otherCase = await w.max.mutation(api.profile.addEntry, { ...args, name: "SARAH" });
    expect(otherCase.same).toBe(false);
    const row = await w.t.run(async (ctx) => await ctx.db.get(first.id));
    expect(row).toMatchObject({ name: "Sarah", details: "Daughter" });
    const doctor = await w.pat.mutation(api.profile.addEntry, { ...args, category: "doctor" });
    expect(doctor.created).toBe(true);
    expect(await countRows(w, "lifeProfileEntries")).toBe(2);
    expect(await auditRows(w, "lifeProfileEntry")).toHaveLength(2);
  });

  test.each([
    ["a blank name", { name: "   " }, "invalid"],
    ["a name that is too long", { name: "n".repeat(MAX_NAME + 1) }, "invalid"],
    [
      "details that are too long",
      { name: "Sarah", details: "d".repeat(MAX_DETAILS + 1) },
      "invalid",
    ],
  ])("add rejects %s", async (_label, fields, code) => {
    const w = await setup();
    await expect(
      w.pat.mutation(api.profile.addEntry, {
        householdId: w.householdId,
        category: "person",
        ...fields,
      }),
    ).rejects.toMatchObject({ data: { code } });
  });

  test("add accepts text at the caps", async () => {
    const w = await setup();
    const result = await w.pat.mutation(api.profile.addEntry, {
      householdId: w.householdId,
      category: "other",
      name: "n".repeat(MAX_NAME),
      details: "d".repeat(MAX_DETAILS),
    });
    expect(result.created).toBe(true);
  });

  test("add refuses a new entry once the household has the most entries", async () => {
    const w = await setup();
    await w.t.run(async (ctx) => {
      for (let i = 0; i < MAX_ENTRIES; i++) {
        await ctx.db.insert("lifeProfileEntries", {
          householdId: w.householdId,
          category: "other",
          name: `Entry ${i}`,
        });
      }
    });
    const add = (name: string) =>
      w.pat.mutation(api.profile.addEntry, { householdId: w.householdId, category: "other", name });
    await expect(add("One more")).rejects.toMatchObject({ data: { code: "limit" } });
    await expect(add("Entry 3")).resolves.toMatchObject({ created: false });
  });

  test("update changes, clears and audits; a no-op writes nothing", async () => {
    const w = await setup();
    const { id } = await w.pat.mutation(api.profile.addEntry, {
      householdId: w.householdId,
      category: "person",
      name: "Sarah",
      details: "Daughter",
    });
    const update = (fields: Record<string, unknown>) =>
      w.max.mutation(api.profile.updateEntry, {
        householdId: w.householdId,
        entryId: id,
        ...fields,
      });
    await update({ category: "doctor", name: "Dr  Sarah Lee" });
    let row = await w.t.run(async (ctx) => await ctx.db.get(id));
    expect(row).toMatchObject({ category: "doctor", name: "Dr Sarah Lee", details: "Daughter" });
    await update({ details: null });
    row = await w.t.run(async (ctx) => await ctx.db.get(id));
    expect(row?.details).toBeUndefined();
    await update({ details: "  " });
    await update({ name: "Dr Sarah Lee" });
    const rows = await auditRows(w, "lifeProfileEntry");
    expect(rows.map((r) => r.action)).toEqual(["insert", "update", "update"]);
    expect(rows[1]).toMatchObject({
      actorUserId: "max",
      detail: {
        category: "doctor",
        name: "Dr Sarah Lee",
        details: "Daughter",
        previous: { category: "person", name: "Sarah", details: "Daughter" },
      },
    });
    expect(rows[2]!.detail).toMatchObject({
      details: null,
      previous: { name: "Dr Sarah Lee", details: "Daughter" },
    });
  });

  test.each([
    ["a name that is too long", { name: "n".repeat(MAX_NAME + 1) }],
    ["details that are too long", { details: "d".repeat(MAX_DETAILS + 1) }],
  ])("update rejects %s and accepts the cap", async (_label, fields) => {
    const w = await setup();
    const { id } = await w.pat.mutation(api.profile.addEntry, {
      householdId: w.householdId,
      category: "person",
      name: "Sarah",
    });
    const update = (changes: Record<string, string>) =>
      w.pat.mutation(api.profile.updateEntry, {
        householdId: w.householdId,
        entryId: id,
        ...changes,
      });
    await expect(update(fields)).rejects.toMatchObject({ data: { code: "invalid" } });
    const atCap = Object.fromEntries(
      Object.entries(fields).map(([key, text]) => [key, text.slice(1)]),
    );
    await expect(update(atCap)).resolves.toBeNull();
  });

  test("update refuses a name another entry of the category already has", async () => {
    const w = await setup();
    const add = (name: string) =>
      w.pat.mutation(api.profile.addEntry, {
        householdId: w.householdId,
        category: "person",
        name,
      });
    await add("Sarah");
    const { id } = await add("Ben");
    await expect(
      w.pat.mutation(api.profile.updateEntry, {
        householdId: w.householdId,
        entryId: id,
        name: "SARAH",
      }),
    ).rejects.toMatchObject({ data: { code: "invalid" } });
    await expect(
      w.pat.mutation(api.profile.updateEntry, {
        householdId: w.householdId,
        entryId: id,
        name: "  ",
      }),
    ).rejects.toMatchObject({ data: { code: "invalid" } });
  });

  test("remove deletes the entry and audits what it was", async () => {
    const w = await setup();
    const { id } = await w.pat.mutation(api.profile.addEntry, {
      householdId: w.householdId,
      category: "habit",
      name: "Morning walk",
    });
    await w.max.mutation(api.profile.removeEntry, { householdId: w.householdId, entryId: id });
    expect(await countRows(w, "lifeProfileEntries")).toBe(0);
    const rows = await auditRows(w, "lifeProfileEntry");
    expect(rows[1]).toMatchObject({
      action: "delete",
      entityId: id,
      detail: { category: "habit", name: "Morning walk" },
    });
    await expect(
      w.max.mutation(api.profile.removeEntry, { householdId: w.householdId, entryId: id }),
    ).rejects.toMatchObject({ data: { code: "not_found" } });
  });
});

describe("sensitive topics", () => {
  test("add makes the guidance one paragraph, lists in creation order and reaches the agent", async () => {
    const w = await setup();
    const add = (topic: string, guidance: string) =>
      w.pat.mutation(api.profile.addTopic, { householdId: w.householdId, topic, guidance });
    await add(" her  husband Robert ", "  He died in 2019.\nSay he loved her very much.  ");
    await add("money", "Say the bills are paid.");
    const list = await w.val.query(api.profile.listTopics, { householdId: w.householdId });
    expect(list.map(({ topic, guidance }) => ({ topic, guidance }))).toEqual([
      { topic: "her husband Robert", guidance: "He died in 2019. Say he loved her very much." },
      { topic: "money", guidance: "Say the bills are paid." },
    ]);
    expect((await agentContext(w)).sensitiveTopics).toEqual(
      list.map(({ topic, guidance }) => ({ topic, guidance })),
    );
    expect(await auditRows(w, "sensitiveTopic")).toMatchObject([
      { action: "insert", detail: { topic: "her husband Robert" } },
      { action: "insert", detail: { topic: "money" } },
    ]);
  });

  test("adding the same topic again returns it, saying whether the stored text is the same", async () => {
    const w = await setup();
    const add = (topic: string, guidance: string) =>
      w.pat.mutation(api.profile.addTopic, { householdId: w.householdId, topic, guidance });
    const first = await add("Money", "A");
    expect(await add("Money", " A ")).toEqual({
      id: first.id,
      created: false,
      same: true,
      confirmed: false,
    });
    expect(await add("money ", "B")).toEqual({
      id: first.id,
      created: false,
      same: false,
      confirmed: false,
    });
    const row = await w.t.run(async (ctx) => await ctx.db.get(first.id));
    expect(row).toMatchObject({ topic: "Money", guidance: "A" });
    expect(await countRows(w, "sensitiveTopics")).toBe(1);
  });

  test.each([
    ["a topic that is too long", { topic: "t".repeat(MAX_TOPIC + 1) }],
    ["guidance that is too long", { guidance: "g".repeat(MAX_GUIDANCE + 1) }],
  ])("update rejects %s and accepts the cap", async (_label, fields) => {
    const w = await setup();
    const { id } = await w.pat.mutation(api.profile.addTopic, {
      householdId: w.householdId,
      topic: "money",
      guidance: "G",
    });
    const update = (changes: Record<string, string>) =>
      w.pat.mutation(api.profile.updateTopic, {
        householdId: w.householdId,
        topicId: id,
        ...changes,
      });
    await expect(update(fields)).rejects.toMatchObject({ data: { code: "invalid" } });
    const atCap = Object.fromEntries(
      Object.entries(fields).map(([key, text]) => [key, text.slice(1)]),
    );
    await expect(update(atCap)).resolves.toBeNull();
  });

  test.each([
    ["a blank topic", { topic: " ", guidance: "G" }],
    ["blank guidance", { topic: "T", guidance: " \n " }],
    ["a topic that is too long", { topic: "t".repeat(MAX_TOPIC + 1), guidance: "G" }],
    ["guidance that is too long", { topic: "T", guidance: "g".repeat(MAX_GUIDANCE + 1) }],
  ])("add rejects %s", async (_label, fields) => {
    const w = await setup();
    await expect(
      w.pat.mutation(api.profile.addTopic, { householdId: w.householdId, ...fields }),
    ).rejects.toMatchObject({ data: { code: "invalid" } });
  });

  test("add refuses a new topic once the household has the most topics", async () => {
    const w = await setup();
    for (let i = 0; i < MAX_TOPICS; i++) {
      await w.pat.mutation(api.profile.addTopic, {
        householdId: w.householdId,
        topic: `Topic ${i}`,
        guidance: "G",
      });
    }
    await expect(
      w.pat.mutation(api.profile.addTopic, {
        householdId: w.householdId,
        topic: "One more",
        guidance: "G",
      }),
    ).rejects.toMatchObject({ data: { code: "limit" } });
  });

  test("update changes, audits, refuses a taken wording and skips a no-op", async () => {
    const w = await setup();
    const add = (topic: string) =>
      w.pat.mutation(api.profile.addTopic, { householdId: w.householdId, topic, guidance: "G" });
    await add("money");
    const { id } = await add("driving");
    const update = (fields: Record<string, unknown>) =>
      w.max.mutation(api.profile.updateTopic, {
        householdId: w.householdId,
        topicId: id,
        ...fields,
      });
    await update({ guidance: "Say the car is in the shop." });
    await update({ guidance: "Say the car is in the shop." });
    await expect(update({ topic: "Money" })).rejects.toMatchObject({ data: { code: "invalid" } });
    await expect(update({ guidance: "" })).rejects.toMatchObject({ data: { code: "invalid" } });
    const row = await w.t.run(async (ctx) => await ctx.db.get(id));
    expect(row).toMatchObject({ topic: "driving", guidance: "Say the car is in the shop." });
    const rows = await auditRows(w, "sensitiveTopic");
    expect(rows.map((r) => r.action)).toEqual(["insert", "insert", "update"]);
    expect(rows[2]!.detail).toEqual({
      topic: "driving",
      previous: { topic: "driving", guidance: "G" },
    });
  });

  test("remove deletes the topic and audits it", async () => {
    const w = await setup();
    const { id } = await w.pat.mutation(api.profile.addTopic, {
      householdId: w.householdId,
      topic: "money",
      guidance: "G",
    });
    await w.pat.mutation(api.profile.removeTopic, { householdId: w.householdId, topicId: id });
    expect(await countRows(w, "sensitiveTopics")).toBe(0);
    expect((await auditRows(w, "sensitiveTopic"))[1]).toMatchObject({
      action: "delete",
      detail: { topic: "money" },
    });
  });
});

describe("agent memory", () => {
  test("a caregiver fact is verified at once and listed with names and local dates", async () => {
    const w = await setup();
    const result = await w.max.mutation(api.profile.addFact, {
      householdId: w.householdId,
      fact: "  Her cat is  called Biscuit ",
    });
    expect(result).toEqual({ id: result.id, created: true, same: true, confirmed: false });
    expect(await w.val.query(api.profile.listMemory, { householdId: w.householdId })).toEqual({
      facts: [
        {
          id: result.id,
          fact: "Her cat is called Biscuit",
          source: "caregiver",
          verified: true,
          verifiedByName: "Max",
          notedOn: "2027-03-10",
          verifiedOn: "2027-03-10",
        },
      ],
      olderUnverified: 0,
    });
    expect(await auditRows(w, "agentMemory")).toMatchObject([
      { action: "insert", actorUserId: "max", detail: { fact: "Her cat is called Biscuit" } },
    ]);
  });

  test("list puts verified facts first, then newest, as the agent reads them", async () => {
    const w = await setup();
    await insertFact(w, "Old senior fact");
    vi.setSystemTime(NOW + 1000);
    await w.pat.mutation(api.profile.addFact, { householdId: w.householdId, fact: "Verified" });
    vi.setSystemTime(NOW + 2000);
    await insertFact(w, "New senior fact");
    const { facts } = await w.pat.query(api.profile.listMemory, { householdId: w.householdId });
    expect(facts.map((f) => [f.fact, f.verified, f.source])).toEqual([
      ["Verified", true, "caregiver"],
      ["New senior fact", false, "senior"],
      ["Old senior fact", false, "senior"],
    ]);
    expect((await agentContext(w)).memory.map((m) => [m.fact, m.verified])).toEqual(
      facts.map((f) => [f.fact, f.verified]),
    );
  });

  test("list shows the newest unverified facts and counts the older ones", async () => {
    const w = await setup();
    const extra = 7;
    await w.t.run(async (ctx) => {
      for (let i = 0; i < UNVERIFIED_SHOWN + extra; i++) {
        await ctx.db.insert("agentMemory", {
          householdId: w.householdId,
          fact: `Said ${i}`,
          source: "senior",
        });
      }
    });
    const { facts, olderUnverified } = await w.pat.query(api.profile.listMemory, {
      householdId: w.householdId,
    });
    expect(facts).toHaveLength(UNVERIFIED_SHOWN);
    expect(facts[0]!.fact).toBe(`Said ${UNVERIFIED_SHOWN + extra - 1}`);
    expect(olderUnverified).toBe(extra);
  });

  test("verifying a senior-stated fact records the caregiver and keeps the source", async () => {
    const w = await setup();
    const factId = await insertFact(w, "Sarah visited on Sunday");
    await w.max.mutation(api.profile.verifyFact, { householdId: w.householdId, factId });
    vi.setSystemTime(NOW + 60_000);
    await w.pat.mutation(api.profile.verifyFact, { householdId: w.householdId, factId });
    const row = await w.t.run(async (ctx) => await ctx.db.get(factId));
    expect(row).toMatchObject({ source: "senior", verifiedBy: "max" });
    expect(row!.verifiedAt).toBeLessThan(NOW + 60_000);
    expect((await auditRows(w, "agentMemory")).map((r) => [r.action, r.actorUserId])).toEqual([
      ["verify", "max"],
    ]);
  });

  test("a correction replaces the text, verifies the fact and keeps its source", async () => {
    const w = await setup();
    const factId = await insertFact(w, "Sarah lives in Bostn");
    await w.pat.mutation(api.profile.correctFact, {
      householdId: w.householdId,
      factId,
      fact: "Sarah lives in Boston",
    });
    const row = await w.t.run(async (ctx) => await ctx.db.get(factId));
    expect(row).toMatchObject({
      fact: "Sarah lives in Boston",
      source: "senior",
      verifiedBy: "pat",
      verifiedAt: expect.any(Number),
    });
    expect((await auditRows(w, "agentMemory"))[0]).toMatchObject({
      action: "correct",
      detail: { fact: "Sarah lives in Boston", previous: "Sarah lives in Bostn", source: "senior" },
    });
  });

  test("correcting with the same text verifies an unverified fact and skips a verified one", async () => {
    const w = await setup();
    const factId = await insertFact(w, "Likes jazz");
    const correct = () =>
      w.pat.mutation(api.profile.correctFact, {
        householdId: w.householdId,
        factId,
        fact: "Likes jazz",
      });
    await correct();
    await correct();
    const row = await w.t.run(async (ctx) => await ctx.db.get(factId));
    expect(row?.verifiedBy).toBe("pat");
    expect(await auditRows(w, "agentMemory")).toHaveLength(1);
  });

  test("a correction may not repeat another fact, nor be blank or too long", async () => {
    const w = await setup();
    await insertFact(w, "Likes jazz");
    const factId = await insertFact(w, "Likes blues");
    for (const fact of ["likes  JAZZ", " ", "f".repeat(MAX_FACT + 1)]) {
      await expect(
        w.pat.mutation(api.profile.correctFact, { householdId: w.householdId, factId, fact }),
      ).rejects.toMatchObject({ data: { code: "invalid" } });
    }
    await expect(
      w.pat.mutation(api.profile.correctFact, {
        householdId: w.householdId,
        factId,
        fact: "f".repeat(MAX_FACT),
      }),
    ).resolves.toBeNull();
  });

  test("adding a fact the senior already stated confirms it instead of duplicating it", async () => {
    const w = await setup();
    const factId = await insertFact(w, "Sarah has two children");
    const result = await w.pat.mutation(api.profile.addFact, {
      householdId: w.householdId,
      fact: "sarah has two children",
    });
    expect(result).toEqual({ id: factId, created: false, same: true, confirmed: true });
    const row = await w.t.run(async (ctx) => await ctx.db.get(factId));
    expect(row).toMatchObject({ fact: "Sarah has two children", verifiedBy: "pat" });
    expect(await countRows(w, "agentMemory")).toBe(1);
  });

  test("adding a verified fact again changes nothing", async () => {
    const w = await setup();
    const first = await w.pat.mutation(api.profile.addFact, {
      householdId: w.householdId,
      fact: "Likes tea",
    });
    const again = await w.max.mutation(api.profile.addFact, {
      householdId: w.householdId,
      fact: "Likes tea",
    });
    expect(again).toEqual({ id: first.id, created: false, same: true, confirmed: false });
    const row = await w.t.run(async (ctx) => await ctx.db.get(first.id));
    expect(row?.verifiedBy).toBe("pat");
    expect(await auditRows(w, "agentMemory")).toHaveLength(1);
  });

  test("a verified fact is found as a duplicate behind many newer unverified ones", async () => {
    const w = await setup();
    await w.pat.mutation(api.profile.addFact, { householdId: w.householdId, fact: "Likes tea" });
    await w.t.run(async (ctx) => {
      for (let i = 0; i < DUPLICATE_SCAN + 5; i++) {
        await ctx.db.insert("agentMemory", {
          householdId: w.householdId,
          fact: `Said ${i}`,
          source: "senior",
        });
      }
    });
    const again = await w.pat.mutation(api.profile.addFact, {
      householdId: w.householdId,
      fact: "likes tea",
    });
    expect(again.created).toBe(false);
  });

  test.each([
    ["blank", "  "],
    ["too long", "f".repeat(MAX_FACT + 1)],
  ])("add rejects a %s fact", async (_label, fact) => {
    const w = await setup();
    await expect(
      w.pat.mutation(api.profile.addFact, { householdId: w.householdId, fact }),
    ).rejects.toMatchObject({ data: { code: "invalid" } });
  });

  test("verified facts are capped so the senior's newest facts still reach the agent", async () => {
    const w = await setup();
    for (let i = 0; i < MAX_VERIFIED_FACTS; i++) {
      vi.setSystemTime(NOW + i);
      await w.pat.mutation(api.profile.addFact, { householdId: w.householdId, fact: `Fact ${i}` });
    }
    const said: string[] = [];
    for (let i = 0; i < 15; i++) {
      vi.setSystemTime(NOW + 1000 + i);
      said.push(`Senior fact ${i}`);
      await insertFact(w, `Senior fact ${i}`);
    }
    const seniorFact = await insertFact(w, "Unconfirmed");
    await expect(
      w.pat.mutation(api.profile.addFact, { householdId: w.householdId, fact: "One more" }),
    ).rejects.toMatchObject({ data: { code: "limit" } });
    await expect(
      w.pat.mutation(api.profile.verifyFact, { householdId: w.householdId, factId: seniorFact }),
    ).rejects.toMatchObject({ data: { code: "limit" } });
    await expect(
      w.pat.mutation(api.profile.correctFact, {
        householdId: w.householdId,
        factId: seniorFact,
        fact: "Corrected",
      }),
    ).rejects.toMatchObject({ data: { code: "limit" } });

    const memory = (await agentContext(w)).memory;
    expect(memory).toHaveLength(50);
    expect(memory.filter((m) => m.verified)).toHaveLength(MAX_VERIFIED_FACTS);
    const unverified = memory.filter((m) => !m.verified).map((m) => m.fact);
    expect(unverified).toHaveLength(50 - MAX_VERIFIED_FACTS);
    expect(unverified).toContain("Unconfirmed");
    expect(unverified).toContain(said[said.length - 1]);

    const { facts } = await w.pat.query(api.profile.listMemory, { householdId: w.householdId });
    await w.pat.mutation(api.profile.correctFact, {
      householdId: w.householdId,
      factId: facts[0]!.id,
      fact: "A verified fact can still be corrected at the cap",
    });
  });

  test("remove deletes any fact and audits it", async () => {
    const w = await setup();
    const factId = await insertFact(w, "Likes rain");
    await w.max.mutation(api.profile.removeFact, { householdId: w.householdId, factId });
    expect(await countRows(w, "agentMemory")).toBe(0);
    expect(await auditRows(w, "agentMemory")).toMatchObject([
      { action: "delete", detail: { fact: "Likes rain", source: "senior" } },
    ]);
  });
});

describe("family messages", () => {
  test("send stores a trimmed caregiver message that the agent reads as the latest", async () => {
    const w = await setup();
    const id = await w.max.mutation(api.profile.sendMessage, {
      householdId: w.householdId,
      body: "  Coming by at noon.\nLove, Max  ",
    });
    const row = await w.t.run(async (ctx) => await ctx.db.get(id));
    expect(row).toMatchObject({
      senderKind: "caregiver",
      senderUserId: "max",
      body: "Coming by at noon.\nLove, Max",
    });
    expect((await agentContext(w)).latestMessage).toEqual({
      from: "Max",
      body: "Coming by at noon.\nLove, Max",
      hasPhoto: false,
      sentAt: expect.any(Number),
      seen: false,
    });
    expect(await auditRows(w, "familyMessage")).toMatchObject([
      { action: "insert", actorUserId: "max", entityId: id, detail: { length: 28 } },
    ]);
  });

  test.each([
    ["blank", " \n "],
    ["too long", "m".repeat(MAX_MESSAGE + 1)],
  ])("send rejects a %s message", async (_label, body) => {
    const w = await setup();
    await expect(
      w.pat.mutation(api.profile.sendMessage, { householdId: w.householdId, body }),
    ).rejects.toMatchObject({ data: { code: "invalid" } });
  });

  test("list shows both directions newest first, with names, mine, seen state and local time", async () => {
    const w = await setup();
    await w.pat.mutation(api.profile.sendMessage, { householdId: w.householdId, body: "Hello" });
    vi.setSystemTime(NOW + 60_000);
    await w.t.run(async (ctx) => {
      await ctx.db.insert("familyMessages", {
        householdId: w.householdId,
        senderKind: "senior",
        body: "I am home",
      });
      await ctx.db.insert("familyMessages", {
        householdId: w.householdId,
        senderKind: "caregiver",
        senderUserId: "former_member",
        body: "Old note",
        seenAt: NOW + 30_000,
      });
    });
    const asPat = await w.pat.query(api.profile.listMessages, { householdId: w.householdId });
    expect(asPat.map((m) => [m.senderName, m.senderKind, m.body, m.seenAt, m.mine])).toEqual([
      ["Family", "caregiver", "Old note", NOW + 30_000, false],
      ["Mom", "senior", "I am home", null, false],
      ["Pat", "caregiver", "Hello", null, true],
    ]);
    expect(asPat[2]).toEqual({
      id: expect.any(String),
      senderKind: "caregiver",
      mine: true,
      senderName: "Pat",
      body: "Hello",
      hasPhoto: false,
      hasAudio: false,
      sentAt: expect.any(Number),
      sentDate: "2027-03-10",
      sentTime: "10:00",
      seenAt: null,
    });
    const asVal = await w.val.query(api.profile.listMessages, { householdId: w.householdId });
    expect(asVal.map((m) => m.mine)).toEqual([false, false, false]);
  });

  test("list honors the limit and rejects one out of range", async () => {
    const w = await setup();
    for (const body of ["one", "two", "three"]) {
      await w.pat.mutation(api.profile.sendMessage, { householdId: w.householdId, body });
    }
    const two = await w.pat.query(api.profile.listMessages, {
      householdId: w.householdId,
      limit: 2,
    });
    expect(two.map((m) => m.body)).toEqual(["three", "two"]);
    for (const limit of [0, 101, 1.5]) {
      await expect(
        w.pat.query(api.profile.listMessages, { householdId: w.householdId, limit }),
      ).rejects.toMatchObject({ data: { code: "invalid" } });
    }
  });
});
