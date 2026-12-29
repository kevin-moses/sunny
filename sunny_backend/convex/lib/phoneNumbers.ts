import { shownBody } from "./mailBody";
import { numberRuns, phoneKey } from "./phoneRuns";
import type { NumberRun } from "./phoneRuns";

export const MAX_CANDIDATES = 5;

const QUOTED_LINE = /^\s*>/;
const QUOTE_START = [
  /^\s*-{2,}\s*(?:original message|forwarded message)/i,
  /^\s*begin forwarded message:/i,
  /^\s*on\b.{5,200}\bwrote:\s*$/i,
  /^\s*_{10,}\s*$/,
];
const HEADER_FROM = /^\s*\*?from:\*?\s/i;
const HEADER_REST = /^\s*\*?(?:sent|date|to|subject):\*?\s/i;
const HEADER_LINES = 4;

const ORDINARY_SHAPE =
  /^(?:\+?1[ .-]?)?(?:\((?<inParens>\d{3})\) ?|(?<plain>\d{3})[ .-])(?<exchange>\d{3})[ .-]\d{4}$/;
const JOINED_BEFORE = /[\p{L}\p{M}\p{N}@_/=#]/u;
const JOINED_AFTER = /^(?:[\p{L}\p{M}\p{N}@_=]|:\p{N}|[\p{Pd}./]\p{L})/u;

const PREMIUM_AREAS = ["900", "976"];
const PERSONAL_AREAS = [
  ...["500", "521", "522", "523", "524", "525", "526", "527", "528", "529", "533", "544"],
  ...["550", "555", "566", "577", "588", "600", "622", "700", "710"],
];
const ISLAND_AREAS = [
  ...["242", "246", "264", "268", "284", "345", "441", "473", "649", "658", "664", "721"],
  ...["758", "767", "784", "809", "829", "849", "868", "869", "876"],
];
const REFUSED_AREAS = new Set([...PREMIUM_AREAS, ...PERSONAL_AREAS, ...ISLAND_AREAS]);
const PREMIUM_EXCHANGE = "976";

function startsQuote(lines: string[], at: number): boolean {
  const line = lines[at] ?? "";
  if (QUOTE_START.some((marker) => marker.test(line))) return true;
  const joined = `${line.trim()} ${lines[at + 1]?.trim() ?? ""}`;
  if (/^\s*on\b/i.test(line) && QUOTE_START.some((marker) => marker.test(joined))) return true;
  return (
    HEADER_FROM.test(line) &&
    lines.slice(at + 1, at + 1 + HEADER_LINES).some((next) => HEADER_REST.test(next))
  );
}

export function ownWords(text: string): string {
  const lines = shownBody(text).text.split("\n");
  const quoteAt = lines.findIndex((_, at) => startsQuote(lines, at));
  return lines
    .slice(0, quoteAt === -1 ? lines.length : quoteAt)
    .filter((line) => !QUOTED_LINE.test(line))
    .join("\n")
    .trim();
}

function isServiceCode(code: string): boolean {
  return code.endsWith("11");
}

function isOrdinaryNumber(area: string, exchange: string): boolean {
  return (
    /^[2-9]/.test(area) &&
    /^[2-9]/.test(exchange) &&
    !isServiceCode(area) &&
    !isServiceCode(exchange) &&
    !REFUSED_AREAS.has(area) &&
    exchange !== PREMIUM_EXCHANGE
  );
}

function withoutOpenBracket(text: string): string {
  return text.includes(")") ? text : text.replace(/^\(/, "");
}

function ordinaryNumber({ text, before, after, ...run }: NumberRun): string | null {
  if (run.extensionUnclear || JOINED_BEFORE.test(before) || JOINED_AFTER.test(after)) return null;
  const phone = withoutOpenBracket(text);
  const groups = ORDINARY_SHAPE.exec(phone)?.groups;
  if (!isOrdinaryNumber(groups?.inParens ?? groups?.plain ?? "", groups?.exchange ?? "")) {
    return null;
  }
  return run.extension === null ? phone : `${phone} ext ${run.extension}`;
}

export function phoneCandidates(text: string): string[] {
  const found = new Map<string, string>();
  for (const phone of numberRuns(text).map(ordinaryNumber)) {
    if (phone !== null && !found.has(phoneKey(phone))) found.set(phoneKey(phone), phone);
  }
  return [...found.values()].slice(0, MAX_CANDIDATES);
}
