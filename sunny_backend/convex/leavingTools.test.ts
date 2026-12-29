import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Id } from "./_generated/dataModel";
import { AGENT_SYSTEM_PROMPT } from "./lib/agentConfig";
import { buildBriefing } from "./lib/agentBriefing";
import { executeAgentTool } from "./lib/agentTools";
import { createFamilyHousehold, makeBackend } from "./testing.helpers";
import type { TestConvex } from "./testing.helpers";

const TODAY = "2026-11-12";

interface Home {
  t: TestConvex;
  householdId: Id<"households">;
}

async function home(): Promise<Home> {
  const t = makeBackend();
  return { t, householdId: await createFamilyHousehold(t) };
}

async function tool(h: Home, name: string, input: Record<string, unknown>) {
  const actor = { kind: "agent", onBehalfOf: "pat", requestId: undefined } as const;
  const { text, isError } = await h.t.run(
    async (ctx) =>
      await executeAgentTool(
        ctx,
        { householdId: h.householdId, actor, now: Date.now() },
        { name, input },
      ),
  );
  return { text, isError, result: isError ? null : JSON.parse(text) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-11-12T15:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the chat tools", () => {
  const MALL = {
    title: "The mall",
    date: TODAY,
    start_time: "14:00",
    leave_at: "13:15",
    directions: ["Take the B12 bus."],
  };

  test("add, read back and clear the fields", async () => {
    const h = await home();
    const added = await tool(h, "add_event", MALL);
    expect(added.result).toMatchObject({ leaveAt: "13:15", directions: ["Take the B12 bus."] });
    expect(added.result.leave_note).toBeUndefined();
    const listed = await tool(h, "get_calendar", { from_date: TODAY, to_date: TODAY });
    expect(listed.result).toMatchObject([
      { leave_at: "13:15", driver: null, directions: ["Take the B12 bus."] },
    ]);
    const briefing = await h.t.run(
      async (ctx) => await buildBriefing(ctx, h.householdId, "pat", Date.now()),
    );
    expect(briefing).toContain('The mall, leave_at 13:15, directions ["Take the B12 bus."]');
    const cleared = await tool(h, "update_event", {
      event_id: added.result.eventId,
      changes: { leave_at: null, directions: null, driver: null },
    });
    expect(cleared.result).toMatchObject({ leaveAt: null, directions: null });
    expect(cleared.result.leave_note).toBeUndefined();
  });

  test("tell the agent when a leave time was removed or is missing", async () => {
    const h = await home();
    const { result } = await tool(h, "add_event", MALL);
    const moved = await tool(h, "update_event", {
      event_id: result.eventId,
      changes: { start_time: "15:00" },
    });
    expect(moved.result.leave_note).toContain("the old leave time 13:15 was removed");
    const driven = await tool(h, "add_event", {
      title: "Dentist",
      date: TODAY,
      start_time: "16:00",
      driver: "Sarah",
    });
    expect(driven.result.leave_note).toContain("only when leave_at is set");
  });

  test("refuse a long step with a message the agent can act on", async () => {
    const h = await home();
    const long = await tool(h, "add_event", { ...MALL, directions: ["x".repeat(60)] });
    expect(long).toMatchObject({
      isError: true,
      text: "Error: Direction 1 is too long for the display: 60 characters, 50 at most",
    });
    const wrong = await tool(h, "add_event", { ...MALL, directions: "Take the bus" });
    expect(wrong.text).toBe("Error: directions must be a list of strings");
  });

  test("the prompt forbids inventing any of it", () => {
    expect(AGENT_SYSTEM_PROMPT).toContain(
      "Never invent or work out a leave time, a start time, an address, a route",
    );
  });
});
