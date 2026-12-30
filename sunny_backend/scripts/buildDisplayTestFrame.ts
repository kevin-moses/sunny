import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DEFAULT_SCREEN, renderFrame } from "../convex/lib/frame";
import { FRAME_CASES } from "../convex/lib/frameFixtures.helpers";
import { encodePacked } from "../convex/lib/framePacked";
import { CAROUSEL_PAGES } from "../convex/lib/validators";

const OUTPUT = fileURLToPath(
  new URL("../../sunny_display/test_sketches/grey_frame/frame_data.h", import.meta.url),
);

const BYTES_PER_LINE = 16;

function header(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += BYTES_PER_LINE) {
    const line = [...bytes.subarray(i, i + BYTES_PER_LINE)];
    lines.push(`  ${line.map((b) => `0x${b.toString(16).padStart(2, "0")}`).join(", ")},`);
  }
  return `#pragma once\n\n#include <Arduino.h>\n\nconst uint8_t FRAME_DATA[] = {\n${lines.join("\n")}\n};\n`;
}

const [caseName = "due", pageName = "now"] = process.argv.slice(2);
const frameCase = FRAME_CASES.find((c) => c.name === caseName);
const page = CAROUSEL_PAGES.find((p) => p === pageName);
if (frameCase === undefined || page === undefined) {
  const cases = FRAME_CASES.map((c) => c.name).join(", ");
  throw new Error(`Pick a case (${cases}) and a page (${CAROUSEL_PAGES.join(", ")})`);
}

const packed = encodePacked(renderFrame(frameCase.state, DEFAULT_SCREEN, page));
writeFileSync(OUTPUT, header(packed));
console.log(`${caseName}/${pageName}: ${packed.length} bytes written to ${OUTPUT}`);
