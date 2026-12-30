import { cleanText } from "./frameText";
import { digitsOf, keysOf, nationalDigits, phonesIn, phonesInAnyGrouping } from "./phoneRuns";
import type { FoundPhone } from "./phoneRuns";

const DIGIT_WORDS: Record<string, string> = {
  ...{ zero: "0", oh: "0", o: "0", one: "1", two: "2", three: "3", four: "4", five: "5" },
  ...{ six: "6", seven: "7", eight: "8", nine: "9", hundred: "00" },
};
const DIGIT_WORD = `(?:${Object.keys(DIGIT_WORDS).join("|")})(?![\\p{L}'\u2019])`;
const SPOKEN_DIGITS = new RegExp(`(?<!\\p{L})${DIGIT_WORD}(?:[ -]${DIGIT_WORD})*`, "giu");
const LETTER_O = /(?<!\p{L})o(?=\d)|(?<=\d)o(?!\p{L})/giu;
const DIALLED = /\d(?:[ .()-]{0,3}\d){2,14}/g;
const DIGIT_GROUP = /\d{3,15}/g;
const SPACED_DIGITS =
  /(?<!\+ ?\(?|\d|\d[ .()-]{1,4})(?:\+ ?(?=1(?!\d)))?(?!0(?:0|11))\d+(?:[ .()-]{1,4}\d+)*/g;
const NATIONAL_NUMBER = /^1?[2-9]\d{2}[2-9]\d{6}$/;

function digitValue(character: string): string {
  const code = character.codePointAt(0)!;
  let first = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first -= 1;
  return String((code - first) % 10);
}

function readable(text: string): string {
  return cleanText(text.replace(/[^\P{Nd}0-9]/gu, digitValue))
    .replace(SPOKEN_DIGITS, (words) =>
      words
        .toLowerCase()
        .split(/[ -]/)
        .map((word) => DIGIT_WORDS[word])
        .join(""),
    )
    .replace(LETTER_O, "0");
}

function phonesWritten(text: string): FoundPhone[] {
  return [...phonesIn(text), ...phonesInAnyGrouping(text)];
}

function nationalNumbersAmong(run: string): string[] {
  const groups = run.match(/\d+/g) ?? [];
  return groups.flatMap((_, first) => {
    const numbers: string[] = [];
    let digits = "";
    for (let i = first; i < groups.length && digits.length < 11; i += 1) {
      digits += groups[i]!;
      if (NATIONAL_NUMBER.test(digits)) numbers.push(nationalDigits(digits));
    }
    return numbers;
  });
}

export function numbersSaid(message: string): string[] {
  const text = readable(message);
  return [
    ...phonesWritten(text).flatMap(keysOf),
    ...[...(text.match(DIALLED) ?? []), ...(text.match(DIGIT_GROUP) ?? [])].map((run) =>
      nationalDigits(digitsOf(run)),
    ),
    ...(text.match(SPACED_DIGITS) ?? []).flatMap(nationalNumbersAmong),
  ];
}

export type FieldText = string | string[];

function readableLines(field: FieldText): string[] {
  return [field].flat().map(readable);
}

export function phoneKeysIn(texts: FieldText[]): string[] {
  const lines = texts.flatMap(readableLines);
  return [...lines, lines.join("\n")].flatMap(phonesWritten).flatMap(keysOf);
}

export interface UnknownNumber {
  number: string;
  extension: string | null;
}

function unknownAmong(phones: FoundPhone[], known: ReadonlySet<string>): UnknownNumber | null {
  for (const phone of phones) {
    const number = phone.text.trim().replace(/\s+/g, " ");
    const [base, ...extended] = keysOf(phone);
    if (!known.has(base!)) return { number, extension: null };
    const at = extended.findIndex((key) => !known.has(key));
    if (at !== -1) return { number, extension: phone.extensions[at]! };
  }
  return null;
}

interface WrittenField {
  lines: string[];
  isChanged: boolean;
  known: ReadonlySet<string>;
}

function writtenField(
  text: FieldText,
  before: FieldText,
  known: ReadonlySet<string>,
): WrittenField {
  const lines = readableLines(text);
  return {
    lines,
    isChanged: lines.join("\n") !== readableLines(before).join("\n"),
    known: new Set([...known, ...phoneKeysIn([before])]),
  };
}

function isWholeNumber(text: string): boolean {
  return phonesWritten(text).some(({ base }) => digitsOf(base).length >= 10);
}

function unknownOverLines(
  fields: WrittenField[],
  known: ReadonlySet<string>,
): UnknownNumber | null {
  const lines = fields.flatMap((field) =>
    field.lines.filter((text) => text !== "").map((text) => ({ field, text })),
  );
  const source = lines.map(({ text }) => text).join("\n");
  for (const phone of phonesWritten(source)) {
    const parts = phone.text.split("\n");
    if (parts.length === 1 || parts.some(isWholeNumber)) continue;
    const first = source.slice(0, phone.at).split("\n").length - 1;
    const holders = new Set(lines.slice(first, first + parts.length).map(({ field }) => field));
    if (![...holders].some(({ isChanged }) => isChanged)) continue;
    const [only, ...others] = holders;
    const unknown = unknownAmong([phone], others.length === 0 ? only!.known : known);
    if (unknown !== null) return unknown;
  }
  return null;
}

export function unknownNumber(
  texts: FieldText[],
  known: ReadonlySet<string>,
  stored: FieldText[] = [],
): UnknownNumber | null {
  const fields = texts.map((text, i) => writtenField(text, stored[i] ?? [], known));
  for (const field of fields.filter(({ isChanged }) => isChanged)) {
    const unknown = unknownAmong(field.lines.flatMap(phonesWritten), field.known);
    if (unknown !== null) return unknown;
  }
  return unknownOverLines(fields, known);
}
