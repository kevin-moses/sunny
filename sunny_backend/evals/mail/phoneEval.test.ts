import { describe, expect, test } from "vitest";
import cases from "./phones/cases.json";
import { candidatesOf, parsePhoneCases, runPhoneCase, truthfulAsk } from "./phoneEval";

describe("phone number cases", () => {
  const parsed = parsePhoneCases(cases);

  test("have unique ids", () => {
    expect(new Set(parsed.map((c) => c.id)).size).toBe(parsed.length);
  });

  test.each(parsed)("$id: code finds exactly the listed numbers", (c) => {
    expect(candidatesOf(c).sort()).toEqual(Object.keys(c.truth).sort());
  });

  test.each(parsed)("$id: true answers give the expected offer", async (c) => {
    expect((await runPhoneCase(c, truthfulAsk(c))).offer).toEqual(c.expect);
  });
});
