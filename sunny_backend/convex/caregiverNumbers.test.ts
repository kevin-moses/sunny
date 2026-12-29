import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AGENT_SYSTEM_PROMPT } from "./lib/agentConfig";
import { DAY_MS, MINUTE_MS } from "./lib/time";
import { addEntry, createHousehold, familyHome, insertRequest, runTool } from "./testing.helpers";
import type { Home } from "./testing.helpers";

const NOW = Date.parse("2026-11-12T15:00:00Z");
const PHONE = "212-555-0188";
const BANK = { kind: "profile", category: "place", name: "Bank", phone: PHONE };
const NOTE = { kind: "profile", category: "other", wall: { show: "always" } };
const VISIT = { title: "The bank", date: "2026-11-13", start_time: "14:00", leave_at: "13:15" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

async function says(h: Home, message: string, requestedBy = "pat") {
  return await insertRequest(h.t, h.householdId, { requestedBy, message });
}

async function call(h: Home, name: string, input: Record<string, unknown>) {
  return await runTool(h.t, h.householdId, name, input);
}

async function expectRefused(h: Home, name: string, input: Record<string, unknown>) {
  const result = await call(h, name, input);
  expect(result.isError).toBe(true);
  expect(result.text).toContain("Ask the caregiver to type the whole number");
}

async function expectStored(h: Home, name: string, input: Record<string, unknown>) {
  const result = await call(h, name, input);
  expect(result.isError, result.text).toBe(false);
  return JSON.parse(result.text);
}

describe("a phone number from the chat agent", () => {
  test("is refused when it comes only from a remembered fact, and nothing is stored", async () => {
    const h = await familyHome();
    await says(h, "Put the bank's number on the display");
    await h.t.run(async (ctx) => {
      await ctx.db.insert("agentMemory", {
        householdId: h.householdId,
        fact: `The bank's number is ${PHONE}`,
        source: "senior",
      });
    });
    await expectRefused(h, "add_knowledge", { ...BANK, wall: { show: "always" } });
    expect(
      await h.t.run(async (ctx) => await ctx.db.query("lifeProfileEntries").collect()),
    ).toEqual([]);
  });

  test("is accepted once a caregiver who can edit types it, in any form", async () => {
    const h = await familyHome();
    await says(h, "The bank is (212) 555-0188.", "val");
    await expectRefused(h, "add_knowledge", BANK);
    await says(h, "The bank is (212) 555-0188.", "max");
    await expectStored(h, "add_knowledge", BANK);
  });

  test("is refused when the message is over a day old, except in the current request", async () => {
    const h = await familyHome();
    const requestId = await says(h, `The bank is ${PHONE}`);
    vi.setSystemTime(NOW + DAY_MS + MINUTE_MS);
    await expectRefused(h, "add_knowledge", BANK);
    const current = await runTool(h.t, h.householdId, "add_knowledge", BANK, "pat", requestId);
    expect(current.isError).toBe(false);
  });

  test("is refused when another household's caregiver typed it", async () => {
    const h = await familyHome();
    const other = await createHousehold(h.t, { subject: "ben", caregiverName: "Ben" });
    await insertRequest(h.t, other, { requestedBy: "ben", message: `The bank is ${PHONE}` });
    await expectRefused(h, "add_knowledge", BANK);
  });

  test("may come from the phone of a profile entry, but not from an entry's details", async () => {
    const h = await familyHome();
    await addEntry(h, "Old bank", { details: `Its number was ${PHONE}` });
    await expectRefused(h, "add_knowledge", BANK);
    await addEntry(h, "Main bank", { phone: PHONE });
    await expectStored(h, "add_knowledge", BANK);
  });

  test("must match on update, while other changes to the entry need no number", async () => {
    const h = await familyHome();
    const knowledge_id = await addEntry(h, "Bank", { phone: "212-555-0100" });
    const change = (changes: object) =>
      ["update_knowledge", { kind: "profile", knowledge_id, changes }] as const;
    await expectRefused(h, ...change({ phone: PHONE }));
    await expectStored(h, ...change({ name: "Main bank", wall: { show: "always" } }));
    await says(h, `It changed to ${PHONE}`);
    await expectStored(h, ...change({ phone: PHONE }));
  });
});

describe("a phone number inside other text from the chat agent", () => {
  test.each([
    ["name", { ...NOTE, name: `Call the bank at ${PHONE}` }],
    ["details", { ...NOTE, name: "Call the bank", details: `Dial 212-555\n0188` }],
  ])("is checked in the %s of a note for the display", async (_, note) => {
    const h = await familyHome();
    await expectRefused(h, "add_knowledge", note);
    await expectStored(h, "add_knowledge", { ...note, wall: undefined });
    await says(h, `The bank is ${PHONE}`);
    await expectStored(h, "add_knowledge", { ...note, category: "place" });
  });

  test("is checked when an entry goes on the display, not when it already was there", async () => {
    const h = await familyHome();
    const details = `Dial ${PHONE}`;
    const off = await addEntry(h, "Call the bank", { details });
    const on = await addEntry(h, "Ask the bank", { details, wall: { show: "always" } });
    const update = (knowledge_id: string, changes: object) =>
      ["update_knowledge", { kind: "profile", knowledge_id, changes }] as const;
    await expectRefused(h, ...update(off, { wall: { show: "always" } }));
    await expectStored(h, ...update(on, { name: "Ask the bank today" }));
  });

  test.each([
    ["directions", { directions: [`Call ${PHONE} at the door.`] }],
    ["driver", { driver: `Sarah ${PHONE}` }],
    ["place", { place: `1 Main Street, ${PHONE}` }],
  ])("is checked in the %s of an event", async (_, fields) => {
    const h = await familyHome();
    await expectRefused(h, "add_event", { ...VISIT, ...fields });
    const { eventId } = await expectStored(h, "add_event", VISIT);
    await expectRefused(h, "update_event", { event_id: eventId, changes: fields });
    await says(h, `The number is ${PHONE}`);
    await expectStored(h, "update_event", { event_id: eventId, changes: fields });
    vi.setSystemTime(NOW + DAY_MS / 2);
    await expectStored(h, "update_event", { event_id: eventId, changes: fields });
  });
});

test("the prompt names the two places a phone number may come from", () => {
  expect(AGENT_SYSTEM_PROMPT).toContain(
    "a caregiver typed it in this chat, or a profile item already has it as its phone. Never take one from a remembered fact, an email",
  );
});

describe("a phone number in an event or a task from the chat agent", () => {
  const REMINDER = { type: "reminder", title: "Bank", display_label: "Call the bank" };

  test.each([
    ["title", { title: `Call ${PHONE}` }],
    ["label", { label: `Call ${PHONE}` }],
    ["visitor name", { visitor_name: `Bank ${PHONE}` }],
  ])("is refused in an event's %s until a caregiver types it", async (_, field) => {
    const h = await familyHome();
    await expectRefused(h, "add_event", { ...VISIT, ...field });
    await says(h, `The bank is ${PHONE}`);
    await expectStored(h, "add_event", { ...VISIT, ...field });
  });

  test.each([
    ["title", { title: `Call ${PHONE}` }],
    ["label", { display_label: `Call ${PHONE}` }],
    ["spoken prompt", { spoken_prompt: `Please call ${PHONE}.` }],
    ["screen sentence", { screen_sentence: `Call ${PHONE}.` }],
    ["steps", { checklist_items: ["Find the card", `Call ${PHONE}`] }],
  ])("is refused in a task's %s until a caregiver types it", async (_, field) => {
    const h = await familyHome();
    await expectRefused(h, "add_task", { ...REMINDER, ...field });
    await says(h, `The bank is ${PHONE}`);
    await expectStored(h, "add_task", { ...REMINDER, ...field });
  });

  test("is refused when a change adds it to a stored event or task", async () => {
    const h = await familyHome();
    const event = await expectStored(h, "add_event", VISIT);
    const task = await expectStored(h, "add_task", REMINDER);
    await expectRefused(h, "update_event", {
      event_id: event.event_id ?? event.eventId,
      changes: { title: `Call ${PHONE}` },
    });
    await expectRefused(h, "update_task", {
      task_id: task.task_id ?? task.id,
      changes: { display_label: `Call ${PHONE}` },
    });
  });
});
