import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { askJev } from "../convex/lib/jevClient";
import { parsePhoneCases, runPhoneCase } from "../evals/mail/phoneEval";

const CASES = new URL("../evals/mail/phones/cases.json", import.meta.url);

async function main(): Promise<void> {
  const cases = parsePhoneCases(JSON.parse(readFileSync(CASES, "utf8")));
  let missed = 0;
  for (const c of cases) {
    const { rule, offer } = await runPhoneCase(c, askJev);
    const ok = isDeepStrictEqual(offer, c.expect);
    if (!ok) missed += 1;
    console.log(`${ok ? "ok  " : "MISS"} ${c.id} (${rule}) ${JSON.stringify(offer)}`);
  }
  console.log(`${cases.length - missed} of ${cases.length} as expected`);
  if (missed > 0) process.exitCode = 1;
}

await main();
