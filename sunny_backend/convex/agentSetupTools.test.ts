import type { JSONValue } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { AGENT_TOOLS } from "./lib/agentTools";
import { MAX_CHANGED_TASKS } from "./agentRuntime";
import { updateHouseholdCore } from "./lib/householdSettings";
import { rememberFactCore } from "./lib/seniorMemory";
import {
  addMember,
  createHousehold,
  insertRequest,
  makeBackend,
  pairFetchingDisplay,
  runTool,
  type TestConvex,
} from "./testing.helpers";

const NOW = Date.parse("2027-03-01T12:00:00Z");

interface World {
  t: TestConvex;
  home: Id<"households">;
  other: Id<"households">;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

async function makeWorld(): Promise<World> {
  const t = makeBackend();
  const home = await createHousehold(t, {
    subject: "pat",
    seniorName: "Mom",
    caregiverName: "Pat",
  });
  await addMember(t, home, "max", "member", "Max");
  await addMember(t, home, "val", "viewer", "Val");
  const other = await createHousehold(t, { subject: "ben", caregiverName: "Ben" });
  return { t, home, other };
}

type JsonObject = { [key: string]: JSONValue };

function objectOf(value: JSONValue | undefined): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Expected a JSON object, got ${JSON.stringify(value)}`);
  }
  return value;
}

function listOf(value: JSONValue | undefined): JSONValue[] {
  if (!Array.isArray(value)) throw new Error(`Expected a JSON array, got ${JSON.stringify(value)}`);
  return value;
}

async function ok(
  t: TestConvex,
  householdId: Id<"households">,
  name: string,
  input: Record<string, unknown>,
): Promise<JsonObject> {
  const result = await runTool(t, householdId, name, input);
  if (result.isError) throw new Error(result.text);
  return objectOf(JSON.parse(result.text));
}

async function added(
  t: TestConvex,
  householdId: Id<"households">,
  input: Record<string, unknown>,
): Promise<JsonObject> {
  return objectOf((await ok(t, householdId, "add_knowledge", input)).stored);
}

async function rows<
  T extends
    | "lifeProfileEntries"
    | "sensitiveTopics"
    | "agentMemory"
    | "auditLog"
    | "householdMembers"
    | "tasks",
>(t: TestConvex, table: T): Promise<Doc<T>[]> {
  return (await t.run(async (ctx) => await ctx.db.query(table).collect())) as Doc<T>[];
}

async function household(t: TestConvex, householdId: Id<"households">): Promise<Doc<"households">> {
  return (await t.run(async (ctx) => await ctx.db.get(householdId)))!;
}

describe("tool list", () => {
  test("the setup tools are offered with the schedule tools", () => {
    const names = AGENT_TOOLS.map((tool) => ("name" in tool ? tool.name : ""));
    for (const name of [
      "get_knowledge",
      "add_knowledge",
      "update_knowledge",
      "remove_knowledge",
      "get_settings",
      "update_settings",
      "add_task",
    ]) {
      expect(names).toContain(name);
    }
    expect(names).not.toContain("set_digest_delivery");
  });
});

describe("add_knowledge", () => {
  test("a profile entry is stored through the About tab's core and shown as stored", async () => {
    const { t, home } = await makeWorld();
    const requestId = await insertRequest(t, home, { requestedBy: "pat", status: "running" });
    const result = await runTool(
      t,
      home,
      "add_knowledge",
      {
        kind: "profile",
        category: "doctor",
        name: "  Dr.   Patel ",
        details: "Her GP\non Main St",
      },
      "pat",
      requestId,
    );
    const parsed = JSON.parse(result.text);
    const [entry] = await rows(t, "lifeProfileEntries");
    expect(parsed).toEqual({
      status: "added",
      stored: {
        kind: "profile",
        knowledge_id: entry!._id,
        category: "doctor",
        name: "Dr. Patel",
        details: "Her GP on Main St",
      },
    });
    expect(entry).toMatchObject({ householdId: home, createdBy: "pat" });
    const listed = await t
      .withIdentity({ subject: "max" })
      .query(api.profile.listEntries, { householdId: home });
    expect(listed.map((e) => e.name)).toEqual(["Dr. Patel"]);
    const audit = (await rows(t, "auditLog")).find((r) => r.entity === "lifeProfileEntry")!;
    expect(audit).toMatchObject({
      action: "insert",
      actorKind: "agent",
      actorUserId: "pat",
      detail: { requestId, name: "Dr. Patel" },
    });
  });

  test("a note and numbers go on the display, and the result says which page has them", async () => {
    const { t, home } = await makeWorld();
    await insertRequest(t, home, { requestedBy: "pat", message: "It is 718-555-0142" });
    const note = await added(t, home, {
      kind: "profile",
      category: "other",
      name: "The elevator is broken",
      details: "Use the stairs until Friday",
      wall: { show: "until", date: "2030-01-04" },
    });
    expect(note).toMatchObject({
      wall: { show: "until", date: "2030-01-04" },
      display_today: "now_page",
      display_status: "none",
    });
    const places = [];
    for (const name of ["Sarah", "Linda", "Pharmacy", "Super", "Neighbor"]) {
      const number = await added(t, home, {
        kind: "profile",
        category: "person",
        name,
        phone: "718-555-0142",
        wall: { show: "always" },
      });
      places.push(number.display_today);
    }
    expect(places).toEqual(["now_page", "now_page", "page_not_drawn", "page_not_drawn", "no_room"]);
    const later = await added(t, home, {
      kind: "profile",
      category: "other",
      name: "Trash day",
      wall: { show: "on", date: "2031-01-04" },
    });
    expect(later.display_today).toBe("not_today");
  });

  test("a number is stored off the display until a change puts it there, pins it and clears it", async () => {
    const { t, home } = await makeWorld();
    await insertRequest(t, home, { requestedBy: "pat", message: "It is 718-555-0142" });
    const stored = await added(t, home, {
      kind: "profile",
      category: "person",
      name: "Sarah",
      phone: "718-555-0142",
    });
    expect(stored).toMatchObject({ phone: "718-555-0142" });
    expect(stored).not.toHaveProperty("wall");
    const update = async (changes: Record<string, unknown>) =>
      objectOf(
        (
          await ok(t, home, "update_knowledge", {
            kind: "profile",
            knowledge_id: stored.knowledge_id,
            changes,
          })
        ).stored,
      );
    const now_pin = { from: "2020-01-01", to: null };
    expect(await update({ wall: { show: "always" }, now_pin })).toMatchObject({
      wall: { show: "always" },
      now_pin,
      display_today: "now_page",
    });
    expect(await update({ now_pin: null })).not.toHaveProperty("now_pin");
    const cleared = await update({ phone: null });
    expect(cleared).not.toHaveProperty("phone");
    expect(cleared).not.toHaveProperty("wall");
    expect(cleared).not.toHaveProperty("display_today");
    expect((await rows(t, "lifeProfileEntries"))[0]).not.toHaveProperty("wall");
  });

  test("says whether the display has a change, also for an item taken off it", async () => {
    const { t, home } = await makeWorld();
    const { showPage } = await pairFetchingDisplay({
      t,
      householdId: home,
      pat: t.withIdentity({ subject: "pat" }),
    });
    const note = { kind: "profile", category: "other", name: "Trash", wall: { show: "always" } };
    expect(await added(t, home, note)).toMatchObject({ display_status: "never_fetched" });
    await showPage("now");
    const stored = await added(t, home, { ...note, name: "The elevator is broken" });
    expect(stored).toMatchObject({ display_today: "now_page", display_status: "change_pending" });
    await showPage("now");
    const statuses = async () => {
      const { profile } = await ok(t, home, "get_knowledge", {});
      return (profile as { display_status?: string }[]).map((entry) => entry.display_status);
    };
    expect(await statuses()).toEqual(["up_to_date", "up_to_date"]);
    vi.setSystemTime(NOW + 20 * 60_000);
    expect(await statuses()).toEqual(["offline_up_to_date", "offline_up_to_date"]);
    const input = { kind: "profile", knowledge_id: stored.knowledge_id };
    const hidden = await ok(t, home, "update_knowledge", { ...input, changes: { wall: null } });
    expect(hidden.stored).toMatchObject({ display_status: "offline_change_pending" });
    expect(hidden.stored).not.toHaveProperty("display_today");
    await ok(t, home, "update_knowledge", { ...input, changes: { wall: { show: "always" } } });
    const removed = await ok(t, home, "remove_knowledge", input);
    expect(removed.removed).toMatchObject({ display_status: "offline_change_pending" });
    expect(removed.removed).not.toHaveProperty("display_today");
  });

  test("a number can become a note in one change", async () => {
    const { t, home } = await makeWorld();
    await insertRequest(t, home, { requestedBy: "pat", message: "It is 718-555-0142" });
    const stored = await added(t, home, {
      kind: "profile",
      category: "other",
      name: "Plumber",
      phone: "718-555-0142",
      wall: { show: "always" },
    });
    const changed = await ok(t, home, "update_knowledge", {
      kind: "profile",
      knowledge_id: stored.knowledge_id,
      changes: { phone: null, wall: { show: "always" } },
    });
    expect(changed.stored).toMatchObject({ wall: { show: "always" }, display_today: "now_page" });
  });

  test.each([
    [{ wall: "always" }, "wall must be an object"],
    [{ wall: { show: "sometimes" } }, "wall.show"],
    [{ wall: { show: "until" } }, "wall.date"],
    [{ wall: { show: "always", date: "2030-01-01" } }, "takes no date"],
    [{ wall: { show: "on", date: "Friday" } }, "real date"],
    [{ phone: "ask Sarah" }, "digits"],
    [{ now_pin: { from: "2030-01-01", to: null } }, "Only a phone number"],
  ])("refuses the display fields %j", async (fields, message) => {
    const { t, home } = await makeWorld();
    const input = { kind: "profile", category: "person", name: "Sarah", ...fields };
    const result = await runTool(t, home, "add_knowledge", input);
    expect(result.isError).toBe(true);
    expect(result.text).toContain(message);
    expect(await rows(t, "lifeProfileEntries")).toEqual([]);
  });

  test("an existing entry is reported, unchanged, as already stored the same or differently", async () => {
    const { t, home } = await makeWorld();
    await ok(t, home, "add_knowledge", {
      kind: "profile",
      category: "person",
      name: "Sarah",
      details: "Daughter",
    });
    const same = await ok(t, home, "add_knowledge", {
      kind: "profile",
      category: "person",
      name: "Sarah",
      details: "Daughter",
    });
    expect(same.status).toBe("already_stored");
    const differs = await ok(t, home, "add_knowledge", {
      kind: "profile",
      category: "person",
      name: "sarah",
      details: "Lives in Boston",
    });
    expect(differs).toMatchObject({
      status: "already_stored_differently",
      stored: { name: "Sarah", details: "Daughter" },
    });
    const nullDetails = await ok(t, home, "add_knowledge", {
      kind: "profile",
      category: "person",
      name: "Sarah",
      details: null,
    });
    expect(nullDetails.status).toBe("already_stored");
    expect(await rows(t, "lifeProfileEntries")).toHaveLength(1);
  });

  test("a topic and a fact are stored; a caregiver fact is verified under the requester", async () => {
    const { t, home } = await makeWorld();
    const topic = await ok(t, home, "add_knowledge", {
      kind: "topic",
      topic: "her husband Robert",
      guidance: "Say he loved her and change the subject gently.",
    });
    expect(topic).toMatchObject({
      status: "added",
      stored: { kind: "topic", topic: "her husband Robert" },
    });
    const fact = await ok(t, home, "add_knowledge", {
      kind: "fact",
      fact: "Her cat is called Biscuit",
    });
    expect(fact.stored).toMatchObject({
      kind: "fact",
      fact: "Her cat is called Biscuit",
      source: "caregiver",
      verified: true,
    });
    expect((await rows(t, "agentMemory"))[0]).toMatchObject({ verifiedBy: "pat" });
  });

  test("adding a fact the senior said confirms it", async () => {
    const { t, home } = await makeWorld();
    await t.run(
      async (ctx) => await rememberFactCore(ctx, { householdId: home, fact: "She likes tulips" }),
    );
    const result = await ok(t, home, "add_knowledge", { kind: "fact", fact: "she likes  TULIPS" });
    expect(result).toMatchObject({
      status: "confirmed",
      stored: { fact: "She likes tulips", source: "senior", verified: true },
    });
  });

  test("bad input is a tool error in the About tab's words", async () => {
    const { t, home } = await makeWorld();
    const long = "x".repeat(121);
    const viaApp = await t
      .withIdentity({ subject: "pat" })
      .mutation(api.profile.addEntry, { householdId: home, category: "person", name: long })
      .catch((e: { data: { message: string } }) => e.data.message);
    const viaChat = await runTool(t, home, "add_knowledge", {
      kind: "profile",
      category: "person",
      name: long,
    });
    expect(viaChat).toEqual({ text: `Error: ${viaApp}`, isError: true });
    expect(
      (
        await runTool(t, home, "add_knowledge", {
          kind: "topic",
          topic: "x",
          guidance: "y",
          name: "z",
        })
      ).text,
    ).toBe("Error: Unknown field name");
    expect(
      (
        await runTool(t, home, "add_knowledge", {
          kind: "profile",
          category: "pet",
          name: "Biscuit",
        })
      ).text,
    ).toMatch(/^Error: category must be one of person, place/);
    expect((await runTool(t, home, "add_knowledge", { kind: "memory", fact: "x" })).text).toBe(
      "Error: kind must be one of profile, topic, fact",
    );
    expect((await runTool(t, home, "add_knowledge", { kind: "fact" })).text).toBe(
      "Error: fact is missing or malformed",
    );
    expect(await rows(t, "lifeProfileEntries")).toHaveLength(0);
  });

  test("the About tab's limits hold in the chat", async () => {
    const { t, home } = await makeWorld();
    await t.run(async (ctx) => {
      for (let i = 0; i < 30; i++) {
        await ctx.db.insert("sensitiveTopics", {
          householdId: home,
          topic: `t${i}`,
          guidance: "g",
        });
      }
    });
    expect(
      (await runTool(t, home, "add_knowledge", { kind: "topic", topic: "one more", guidance: "g" }))
        .text,
    ).toBe("Error: The playbook holds at most 30 topics");
  });
});

describe("update_knowledge and remove_knowledge", () => {
  test("an entry is corrected, its details cleared, and the change audited with the previous text", async () => {
    const { t, home } = await makeWorld();
    const stored = await added(t, home, {
      kind: "profile",
      category: "doctor",
      name: "Dr. Patel",
      details: "GP",
    });
    const renamed = await ok(t, home, "update_knowledge", {
      kind: "profile",
      knowledge_id: stored.knowledge_id,
      changes: { name: "Dr. Shah", details: null },
    });
    expect(renamed.stored).toEqual({ ...stored, name: "Dr. Shah", details: null });
    const audit = (await rows(t, "auditLog")).filter((r) => r.action === "update");
    expect(audit[0]?.detail).toMatchObject({ name: "Dr. Shah", previous: { name: "Dr. Patel" } });
  });

  test("a fact the senior said is corrected or confirmed, keeping its source", async () => {
    const { t, home } = await makeWorld();
    await t.run(async (ctx) => {
      await rememberFactCore(ctx, { householdId: home, fact: "My son visits on Sundays" });
      await rememberFactCore(ctx, { householdId: home, fact: "I walk at noon" });
    });
    const [sons, walk] = (await rows(t, "agentMemory")).map((r) => r._id);
    const corrected = await ok(t, home, "update_knowledge", {
      kind: "fact",
      knowledge_id: sons,
      changes: { fact: "Her son visits on Saturdays" },
    });
    expect(corrected.stored).toMatchObject({
      fact: "Her son visits on Saturdays",
      source: "senior",
      verified: true,
    });
    const confirmed = await ok(t, home, "update_knowledge", {
      kind: "fact",
      knowledge_id: walk,
      changes: { verified: true },
    });
    expect(confirmed.stored).toMatchObject({ fact: "I walk at noon", verified: true });
    expect(
      (
        await runTool(t, home, "update_knowledge", {
          kind: "fact",
          knowledge_id: walk,
          changes: { verified: false },
        })
      ).text,
    ).toBe("Error: verified can only be true; use remove_knowledge for a wrong fact");
    expect(
      (
        await runTool(t, home, "update_knowledge", {
          kind: "fact",
          knowledge_id: walk,
          changes: {},
        })
      ).text,
    ).toBe("Error: changes is empty");
  });

  test("remove_knowledge deletes the item and names what it removed", async () => {
    const { t, home } = await makeWorld();
    const stored = await added(t, home, {
      kind: "topic",
      topic: "money",
      guidance: "Say Pat handles it.",
    });
    const result = await ok(t, home, "remove_knowledge", {
      kind: "topic",
      knowledge_id: stored.knowledge_id,
    });
    expect(result).toEqual({ removed: stored });
    expect(await rows(t, "sensitiveTopics")).toHaveLength(0);
    expect(
      (await rows(t, "auditLog")).some((r) => r.action === "delete" && r.actorUserId === "pat"),
    ).toBe(true);
  });

  test("an id of the wrong kind is refused", async () => {
    const { t, home } = await makeWorld();
    const stored = await added(t, home, { kind: "fact", fact: "Likes jazz" });
    expect(
      (
        await runTool(t, home, "remove_knowledge", {
          kind: "profile",
          knowledge_id: stored.knowledge_id,
        })
      ).text,
    ).toMatch(/^Error: knowledge_id is not a valid knowledge id/);
  });
});

describe("get_knowledge", () => {
  test("lists all three kinds, or one", async () => {
    const { t, home } = await makeWorld();
    await ok(t, home, "add_knowledge", {
      kind: "profile",
      category: "place",
      name: "Riverside Park",
    });
    await ok(t, home, "add_knowledge", { kind: "fact", fact: "Likes jazz" });
    const all = await ok(t, home, "get_knowledge", {});
    expect(listOf(all.profile).map((e) => objectOf(e).name)).toEqual(["Riverside Park"]);
    expect(all.topics).toEqual([]);
    expect(listOf(all.facts).map((f) => objectOf(f).fact)).toEqual(["Likes jazz"]);
    expect(all.older_unverified_facts).toBe(0);
    expect(Object.keys(await ok(t, home, "get_knowledge", { kind: "topic" }))).toEqual(["topics"]);
  });
});

describe("memory rule", () => {
  test("what the senior says never overwrites a fact a caregiver stored by chat", async () => {
    const { t, home } = await makeWorld();
    const stored = await added(t, home, {
      kind: "fact",
      fact: "Her cat is called Biscuit",
    });
    const again = await t.run(
      async (ctx) =>
        await rememberFactCore(ctx, { householdId: home, fact: "her cat is called biscuit" }),
    );
    expect(again).toEqual({ status: "already_known" });
    await t.run(
      async (ctx) =>
        await rememberFactCore(ctx, { householdId: home, fact: "My cat is called Max" }),
    );
    const facts = await rows(t, "agentMemory");
    expect(facts.find((f) => f._id === stored.knowledge_id)).toMatchObject({
      fact: "Her cat is called Biscuit",
      source: "caregiver",
      verifiedBy: "pat",
    });
    const senior = facts.find((f) => f.fact === "My cat is called Max");
    expect(senior?.source).toBe("senior");
    expect(senior?.verifiedAt).toBeUndefined();
  });
});

describe("settings", () => {
  test("get_settings returns every setting and the caregivers", async () => {
    const { t, home } = await makeWorld();
    await t.run(
      async (ctx) => await ctx.db.insert("pushTokens", { userId: "max", token: "max-1" }),
    );
    expect(await ok(t, home, "get_settings", {})).toEqual({
      digest_time: "19:00",
      share_transcripts: false,
      weather_location: null,
      caregivers: [
        { name: "Max", role: "member", reachable: true },
        { name: "Pat", role: "primary", reachable: false },
        { name: "Val", role: "viewer", reachable: false },
      ],
    });
  });

  test("update_settings stores the digest time, sharing and place, audited under the requester", async () => {
    const { t, home } = await makeWorld();
    const result = await ok(t, home, "update_settings", {
      digest_time: "20:30",
      share_transcripts: true,
      weather_location: " Brooklyn, NY ",
    });
    expect(result).toMatchObject({
      digest_time: "20:30",
      share_transcripts: true,
      weather_location: "Brooklyn, NY",
    });
    expect(await household(t, home)).toMatchObject({
      digestTime: "20:30",
      shareTranscripts: true,
      weatherLocation: "Brooklyn, NY",
    });
    const audit = (await rows(t, "auditLog")).find((r) => r.action === "update_settings")!;
    expect(audit).toMatchObject({
      actorKind: "agent",
      actorUserId: "pat",
      detail: { digestTime: "20:30", shareTranscripts: true, weatherLocation: "Brooklyn, NY" },
    });
    for (const clear of [null, ""]) {
      await ok(t, home, "update_settings", { weather_location: "Queens" });
      expect(
        (await ok(t, home, "update_settings", { weather_location: clear })).weather_location,
      ).toBeNull();
      expect((await household(t, home)).weatherLocation).toBeUndefined();
    }
  });

  test("a bad time is refused with households.update's error and changes nothing", async () => {
    const { t, home } = await makeWorld();
    const viaApp = await t
      .withIdentity({ subject: "pat" })
      .mutation(api.households.update, { householdId: home, digestTime: "7pm" })
      .catch((e: { data: { message: string } }) => e.data.message);
    expect(viaApp).toBe("Digest time must be HH:MM");
    for (const time of ["7pm", "25:00", "7:00"]) {
      expect(await runTool(t, home, "update_settings", { digest_time: time })).toEqual({
        text: `Error: ${viaApp}`,
        isError: true,
      });
    }
    expect((await household(t, home)).digestTime).toBe("19:00");
  });

  test("a change that changes nothing writes no audit row; a cleared place is audited as null", async () => {
    const { t, home } = await makeWorld();
    await ok(t, home, "update_settings", { digest_time: "19:00", share_transcripts: false });
    expect((await rows(t, "auditLog")).some((r) => r.action === "update_settings")).toBe(false);
    await ok(t, home, "update_settings", { weather_location: "Queens" });
    await ok(t, home, "update_settings", { weather_location: "" });
    const audits = (await rows(t, "auditLog")).filter((r) => r.action === "update_settings");
    expect(audits.map((r) => r.detail)).toEqual([
      { weatherLocation: "Queens" },
      { weatherLocation: null },
    ]);
  });

  test("updateHouseholdCore returns the row as stored after a timezone change", async () => {
    const { t, home } = await makeWorld();
    await t.run(async (ctx) => await ctx.db.patch(home, { lastDigestDate: "2027-02-28" }));
    const after = await t.run(
      async (ctx) =>
        await updateHouseholdCore(ctx, { kind: "agent", onBehalfOf: "pat" }, home, {
          timezone: "America/Chicago",
        }),
    );
    expect(after.timezone).toBe("America/Chicago");
    expect(after.lastDigestDate).toBeUndefined();
  });

  test("update_settings refuses unknown fields, wrong types and an empty change", async () => {
    const { t, home } = await makeWorld();
    for (const key of ["timezone", "on_call"]) {
      expect((await runTool(t, home, "update_settings", { [key]: "x" })).text).toBe(
        `Error: Unknown field ${key}`,
      );
    }
    expect((await runTool(t, home, "update_settings", { share_transcripts: "yes" })).text).toBe(
      "Error: share_transcripts must be true or false",
    );
    expect((await runTool(t, home, "update_settings", {})).text).toBe("Error: Nothing to change");
  });
});

describe("household scoping", () => {
  test("a knowledge_id of another household is not found and nothing changes", async () => {
    const { t, home, other } = await makeWorld();
    const stored = await added(t, other, {
      kind: "fact",
      fact: "Walter likes chess",
    });
    for (const [name, input] of [
      [
        "update_knowledge",
        { kind: "fact", knowledge_id: stored.knowledge_id, changes: { fact: "x" } },
      ],
      ["remove_knowledge", { kind: "fact", knowledge_id: stored.knowledge_id }],
    ] as const) {
      expect(await runTool(t, home, name, input)).toEqual({
        text: "Error: Fact not found",
        isError: true,
      });
    }
    expect((await rows(t, "agentMemory"))[0]).toMatchObject({
      fact: "Walter likes chess",
      householdId: other,
    });
    expect((await ok(t, home, "get_knowledge", {})).facts).toEqual([]);
  });

  test("no tool takes a household id", async () => {
    const { t, home } = await makeWorld();
    expect((await runTool(t, home, "get_settings", { household_id: "x" })).text).toBe(
      "Error: Unknown field household_id",
    );
    expect((await runTool(t, home, "get_knowledge", { household_id: "x" })).text).toBe(
      "Error: Unknown field household_id",
    );
  });

  test("a viewer's request runs no tool through the runtime; an editor's does", async () => {
    const { t, home } = await makeWorld();
    const call = (id: string) => ({
      toolUseId: id,
      name: "add_knowledge",
      input: JSON.stringify({ kind: "fact", fact: "Likes jazz" }),
    });
    const byViewer = await insertRequest(t, home, { requestedBy: "val", status: "running" });
    expect(
      await t.mutation(internal.agentRuntime.executeToolCalls, {
        requestId: byViewer,
        calls: [call("v1")],
      }),
    ).toMatchObject({ kind: "failed" });
    expect(await rows(t, "agentMemory")).toHaveLength(0);
    const byEditor = await insertRequest(t, home, { requestedBy: "max", status: "running" });
    await t.mutation(internal.agentRuntime.executeToolCalls, {
      requestId: byEditor,
      calls: [call("m1")],
    });
    expect((await rows(t, "agentMemory"))[0]).toMatchObject({
      householdId: home,
      verifiedBy: "max",
    });
  });
});

describe("wording cards", () => {
  async function runRequest(
    t: TestConvex,
    home: Id<"households">,
    calls: Array<[string, object]>,
    requestedBy = "pat",
  ): Promise<Id<"agentRequests">> {
    const requestId = await insertRequest(t, home, { requestedBy, status: "running" });
    await t.mutation(internal.agentRuntime.executeToolCalls, {
      requestId,
      calls: calls.map(([name, input], i) => ({
        toolUseId: `${requestId}-${i}`,
        name,
        input: JSON.stringify(input),
      })),
    });
    await t.run(
      async (ctx) => await ctx.db.patch(requestId, { status: "succeeded", reply: "Done." }),
    );
    return requestId;
  }

  async function wordingOf(
    t: TestConvex,
    home: Id<"households">,
    requestId: Id<"agentRequests">,
    subject = "pat",
  ): Promise<unknown[] | undefined> {
    const items = await t
      .withIdentity({ subject })
      .query(api.agentRequests.transcript, { householdId: home });
    const item = items.find((i) => i.type === "request" && i.id === requestId);
    return item?.type === "request" ? item.wording : undefined;
  }

  const PILLS = {
    type: "medication",
    title: "Morning pills",
    display_label: "Morning pills",
    times: ["08:00", "20:00"],
  };

  test("add_task gives a card with the label, the display's time and the spoken sentence", async () => {
    const { t, home } = await makeWorld();
    const requestId = await runRequest(t, home, [["add_task", PILLS]]);
    const [task] = await rows(t, "tasks");
    expect(await wordingOf(t, home, requestId)).toEqual([
      {
        taskId: task!._id,
        label: "Morning pills",
        time: "8:00",
        times: ["08:00", "20:00"],
        sentence: "Time for Morning pills, at 8 o'clock. Press Done when you have taken them.",
        screenSentence: null,
      },
    ]);
    const request = await t.run(async (ctx) => await ctx.db.get(requestId));
    expect(request?.changedTaskIds).toEqual([task!._id]);
  });

  test("two tasks changed in one request give two cards, in order of first change", async () => {
    const { t, home } = await makeWorld();
    const WALK = { type: "routine", title: "Walk", display_label: "Walk", times: ["15:00"] };
    await runRequest(t, home, [["add_task", PILLS]]);
    await runRequest(t, home, [["add_task", WALK]]);
    const [pills, walk] = await rows(t, "tasks");
    const requestId = await runRequest(t, home, [
      ["update_task", { task_id: walk!._id, changes: { display_label: "Afternoon walk" } }],
      ["update_task", { task_id: pills!._id, changes: { display_label: "Pills" } }],
      ["update_task", { task_id: walk!._id, changes: { title: "Walk outside" } }],
    ]);
    const cards = (await wordingOf(t, home, requestId)) as { taskId: string; label: string }[];
    expect(cards.map((c) => [c.taskId, c.label])).toEqual([
      [walk!._id, "Afternoon walk"],
      [pills!._id, "Pills"],
    ]);
  });

  test("a request records at most MAX_CHANGED_TASKS tasks", async () => {
    const { t, home } = await makeWorld();
    const calls = Array.from({ length: MAX_CHANGED_TASKS + 1 }, (_, i): [string, object] => [
      "add_task",
      { type: "routine", title: `Task ${i}`, display_label: `Task ${i}`, times: ["09:00"] },
    ]);
    const requestId = await runRequest(t, home, calls);
    expect(await rows(t, "tasks")).toHaveLength(MAX_CHANGED_TASKS + 1);
    expect(await wordingOf(t, home, requestId)).toHaveLength(MAX_CHANGED_TASKS);
  });

  test("a task of another household on the request row gets no card", async () => {
    const { t, home, other } = await makeWorld();
    const foreign = await runRequest(t, other, [["add_task", PILLS]], "ben");
    const [task] = await rows(t, "tasks");
    expect(await wordingOf(t, other, foreign, "ben")).toHaveLength(1);
    const requestId = await insertRequest(t, home, { requestedBy: "pat", status: "succeeded" });
    await t.run(async (ctx) => await ctx.db.patch(requestId, { changedTaskIds: [task!._id] }));
    expect(await wordingOf(t, home, requestId)).toEqual([]);
  });

  test("the card is live: a later change shows, a written prompt is used as is", async () => {
    const { t, home } = await makeWorld();
    const first = await runRequest(t, home, [["add_task", PILLS]]);
    const [task] = await rows(t, "tasks");
    const second = await runRequest(t, home, [
      [
        "update_task",
        {
          task_id: task!._id,
          changes: { display_label: "Pills", spoken_prompt: "Pills now, please." },
        },
      ],
      ["update_task", { task_id: task!._id, changes: { title: "AM pills" } }],
    ]);
    const card = {
      taskId: task!._id,
      label: "Pills",
      time: "8:00",
      times: ["08:00", "20:00"],
      sentence: "Pills now, please.",
      screenSentence: null,
    };
    expect(await wordingOf(t, home, first)).toEqual([card]);
    expect(await wordingOf(t, home, second)).toEqual([card]);
  });

  test("the card carries the screen sentence live and loses it when the label changes", async () => {
    const { t, home } = await makeWorld();
    const first = await runRequest(t, home, [
      ["add_task", { ...PILLS, screen_sentence: "Take your morning pills." }],
    ]);
    const [task] = await rows(t, "tasks");
    const screenSentenceOf = async (id: Id<"agentRequests">) =>
      ((await wordingOf(t, home, id)) as { screenSentence: string | null }[])[0]!.screenSentence;
    expect(await screenSentenceOf(first)).toBe("Take your morning pills.");
    await runRequest(t, home, [
      ["update_task", { task_id: task!._id, changes: { display_label: "Pills" } }],
    ]);
    expect(await screenSentenceOf(first)).toBeNull();
  });

  test("an anytime task's card has no sentence", async () => {
    const { t, home } = await makeWorld();
    const requestId = await runRequest(t, home, [
      ["add_task", { type: "routine", title: "Water plants", display_label: "Water the plants" }],
    ]);
    expect(await wordingOf(t, home, requestId)).toEqual([
      expect.objectContaining({
        label: "Water the plants",
        time: "Anytime",
        times: [],
        sentence: null,
      }),
    ]);
  });

  test("a stopped task and a failed call have no card", async () => {
    const { t, home } = await makeWorld();
    const requestId = await runRequest(t, home, [
      ["add_task", PILLS],
      ["add_task", { type: "medication", title: "No time", display_label: "No time" }],
    ]);
    expect(await wordingOf(t, home, requestId)).toHaveLength(1);
    const [task] = await rows(t, "tasks");
    await runRequest(t, home, [["stop_task", { task_id: task!._id }]]);
    expect(await wordingOf(t, home, requestId)).toEqual([]);
  });

  test("a viewer gets no requests and so no cards", async () => {
    const { t, home } = await makeWorld();
    const requestId = await runRequest(t, home, [["add_task", PILLS]]);
    expect(await wordingOf(t, home, requestId, "val")).toBeUndefined();
    const items = await t
      .withIdentity({ subject: "val" })
      .query(api.agentRequests.transcript, { householdId: home });
    expect(items.every((i) => i.type === "post")).toBe(true);
  });
});
