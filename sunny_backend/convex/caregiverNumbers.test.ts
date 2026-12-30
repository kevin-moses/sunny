import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { AGENT_SYSTEM_PROMPT } from "./lib/agentConfig";
import { DAY_MS, MINUTE_MS } from "./lib/time";
import {
  addEntry,
  createHousehold,
  familyHome,
  insertEvent,
  insertRequest,
  runTool,
} from "./testing.helpers";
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

async function addReminder(h: Home, title: string) {
  const { householdId } = h;
  const task = {
    householdId,
    type: "reminder",
    title,
    displayLabel: title,
    times: ["15:00"],
  } as const;
  return await h.pat.mutation(api.tasks.create, { ...task, times: [...task.times] });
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

  test.each<[string, (h: Home) => Promise<unknown>]>([
    ["the phone of a profile entry", (h) => addEntry(h, "Main bank", { phone: PHONE })],
    ["an entry's details", (h) => addEntry(h, "Bank", { details: `Its number is ${PHONE}` })],
    ["a task", (h) => addReminder(h, `Call the bank ${PHONE}`)],
  ])("may come from %s of this household", async (_, store) => {
    const h = await familyHome();
    await expectRefused(h, "add_knowledge", { ...BANK, name: "Savings bank" });
    await store(h);
    await expectStored(h, "add_knowledge", { ...BANK, name: "Savings bank" });
  });

  test("may not come from an event, which a linked calendar can write", async () => {
    const h = await familyHome();
    await insertEvent(h.t, h.householdId, {
      title: `Plumber ${PHONE}`,
      startsOn: "2026-11-12",
      startTime: "09:00",
    });
    await expectRefused(h, "add_knowledge", BANK);
  });

  test("may not come from a reminder the senior asked for, which can still be moved", async () => {
    const h = await familyHome();
    const task_id = await addReminder(h, `Call ${PHONE}`);
    await h.t.run(async (ctx) => await ctx.db.patch(task_id, { createdByKind: "senior" }));
    await expectRefused(h, "add_knowledge", BANK);
    await expectStored(h, "update_task", { task_id, changes: { times: ["16:00"] } });
  });

  test("may be stored without the menu choice that was typed after it", async () => {
    const h = await familyHome();
    await says(h, `Put the pharmacy on the display: ${PHONE}, press 2`);
    const refused = await call(h, "add_knowledge", { ...BANK, phone: `${PHONE} ext 2` });
    expect(refused.text).toContain(`type the whole number here as "${PHONE} ext 2"`);
    expect(refused.text).toContain(`store ${PHONE} alone and put "press 2" in the text`);
    await expectStored(h, "add_knowledge", { ...BANK, details: "Press 2 for refills" });
  });

  test("is not found in an address copied from another event", async () => {
    const h = await familyHome();
    const place = "550 First Ave, New York, NY 10016-1234";
    await expectStored(h, "add_event", { ...VISIT, title: "Eye exam", place });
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
    await expectRefused(h, "add_knowledge", { ...note, wall: undefined });
    await says(h, `The bank is ${PHONE}`);
    await expectStored(h, "add_knowledge", { ...note, category: "place" });
  });

  test("is not checked again when an entry that has it changes or goes on the display", async () => {
    const h = await familyHome();
    const knowledge_id = await addEntry(h, "Call the bank", { details: `Dial ${PHONE}` });
    const update = (changes: object) =>
      ["update_knowledge", { kind: "profile", knowledge_id, changes }] as const;
    await expectStored(h, ...update({ wall: { show: "always" } }));
    await expectStored(h, ...update({ name: "Ask the bank today" }));
    await expectRefused(h, ...update({ details: "Dial 212-555-0199" }));
  });

  test.each([
    ["a note", "add_knowledge", { ...NOTE, name: "Bank 212-555", details: "0188 is the rest" }],
    [
      "directions",
      "add_event",
      { ...VISIT, directions: ["Call the bank at 212-555", "then 0188 at the door"] },
    ],
  ])("is refused when it is split over the lines of %s", async (_, tool, input) => {
    await expectRefused(await familyHome(), tool, input);
  });

  test("is refused when a change completes a number that is half stored", async () => {
    const h = await familyHome();
    const knowledge_id = await addEntry(h, "Bank 212-555");
    await expectRefused(h, "update_knowledge", {
      kind: "profile",
      knowledge_id,
      changes: { details: "0188" },
    });
  });

  test("is refused in a fact and a topic, new or changed, until a caregiver types it", async () => {
    const h = await familyHome();
    const fact = await expectStored(h, "add_knowledge", { kind: "fact", fact: "She banks" });
    const topic = await expectStored(h, "add_knowledge", {
      kind: "topic",
      topic: "Money",
      guidance: "Say it is safe",
    });
    const writes = [
      ["add_knowledge", { kind: "fact", fact: `The bank is ${PHONE}` }],
      ["add_knowledge", { kind: "topic", topic: "Bank", guidance: `Say to call ${PHONE}` }],
      [
        "update_knowledge",
        {
          kind: "fact",
          knowledge_id: fact.stored.knowledge_id,
          changes: { fact: `Her bank is at ${PHONE}` },
        },
      ],
      [
        "update_knowledge",
        {
          kind: "topic",
          knowledge_id: topic.stored.knowledge_id,
          changes: { guidance: `Say to call ${PHONE}` },
        },
      ],
    ] as const;
    for (const [tool, input] of writes) await expectRefused(h, tool, input);
    await says(h, `The bank is ${PHONE}`);
    for (const [tool, input] of writes) await expectStored(h, tool, input);
  });

  test("is not checked in what a caregiver writes in the app", async () => {
    const h = await familyHome();
    const { householdId } = h;
    await h.pat.mutation(api.profile.addFact, { householdId, fact: `The bank is ${PHONE}` });
    await h.pat.mutation(api.profile.addTopic, {
      householdId,
      topic: "Money",
      guidance: `Call ${PHONE}`,
    });
    await h.pat.mutation(api.calendar.addEvent, {
      householdId,
      title: "Bank",
      onDate: "2026-11-13",
      startTime: "14:00",
      notes: `Call ${PHONE}`,
    });
  });

  test.each([
    ["directions", { directions: [`Call ${PHONE} at the door.`] }],
    ["driver", { driver: `Sarah ${PHONE}` }],
    ["place", { place: `1 Main Street, ${PHONE}` }],
    ["notes", { notes: `Call ${PHONE} first` }],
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

describe("a number that an event, a task or a topic has already stored", () => {
  async function linkedVisit(h: Home, fields: object) {
    return await insertEvent(h.t, h.householdId, {
      title: "Bank",
      startsOn: "2026-11-13",
      startTime: "14:00",
      ...fields,
    });
  }

  test("may not be copied from an event's place into another field", async () => {
    const h = await familyHome();
    const event_id = await linkedVisit(h, { place: `1 Main Street, ${PHONE}` });
    const update = (changes: object) => ["update_event", { event_id, changes }] as const;
    await expectRefused(h, ...update({ label: `Bank ${PHONE}` }));
    await expectRefused(h, ...update({ directions: ["Go in.", `Call ${PHONE}`] }));
    await expectRefused(h, ...update({ place: "1 Main Street", notes: PHONE }));
    await expectStored(h, ...update({ start_time: "15:00" }));
    await expectStored(h, ...update({ directions: ["Go in."] }));
    await expectStored(h, ...update({ place: `2 Main Street, ${PHONE}` }));
  });

  test("may stay in directions while another direction changes", async () => {
    const h = await familyHome();
    const directions = ["Take the bus.", "Call 212-555", "then 0188"];
    const event_id = await linkedVisit(h, { directions });
    const update = (changes: object) => ["update_event", { event_id, changes }] as const;
    await expectStored(h, ...update({ directions: ["Walk.", ...directions.slice(1)] }));
    await expectStored(h, ...update({ notes: "Bring the card" }));
  });

  test("is refused when a change completes a number that a stored field starts", async () => {
    const h = await familyHome();
    const event_id = await linkedVisit(h, { place: "Bank 212-555" });
    await expectRefused(h, "update_event", { event_id, changes: { driver: "0188 Sarah" } });
    await expectStored(h, "update_event", { event_id, changes: { driver: "Sarah" } });
  });

  test("does not make a foreign number refused because digits follow in the next field", async () => {
    const h = await familyHome();
    const event_id = await linkedVisit(h, { place: "Call +44 20 7946 0958" });
    await expectStored(h, "update_event", { event_id, changes: { driver: "10 Main Cars" } });
  });

  test("may not be copied between the fields of the senior's reminder", async () => {
    const h = await familyHome();
    const task_id = await addReminder(h, "Call the bank");
    await h.t.run(async (ctx) => {
      await ctx.db.patch(task_id, { createdByKind: "senior", title: `Call ${PHONE}` });
    });
    const update = (changes: object) => ["update_task", { task_id, changes }] as const;
    await expectRefused(h, ...update({ display_label: `Call ${PHONE}` }));
    await expectStored(h, ...update({ display_label: "Ask the bank" }));
    await expectStored(h, ...update({ title: `Please call ${PHONE}` }));
  });

  test("may not be copied from a topic's name into its guidance", async () => {
    const h = await familyHome();
    const { id: knowledge_id } = await h.pat.mutation(api.profile.addTopic, {
      householdId: h.householdId,
      topic: `Bank ${PHONE}`,
      guidance: "Say it is safe",
    });
    const update = (changes: object) =>
      ["update_knowledge", { kind: "topic", knowledge_id, changes }] as const;
    await expectRefused(h, ...update({ guidance: `Say to call ${PHONE}` }));
    await expectStored(h, ...update({ guidance: "Say it is safe there" }));
  });
});

test("the prompt names the two places a phone number may come from", () => {
  expect(AGENT_SYSTEM_PROMPT).toContain(
    "a caregiver typed it in this chat, or a profile item or a task already has it. Never take one from a remembered fact, the calendar, an email",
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
