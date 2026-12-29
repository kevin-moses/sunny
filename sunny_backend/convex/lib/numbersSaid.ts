import { cleanText } from "./frameText";
import { digitsOf, keysOf, nationalDigits, phonesIn } from "./phoneRuns";

const DIGIT_WORDS: Record<string, string> = {
  ...{ zero: "0", oh: "0", o: "0", one: "1", two: "2", three: "3", four: "4", five: "5" },
  ...{ six: "6", seven: "7", eight: "8", nine: "9", hundred: "00" },
};
const DIGIT_WORD = `(?:${Object.keys(DIGIT_WORDS).join("|")})(?![\\p{L}'\u2019])`;
const SPOKEN_DIGITS = new RegExp(`(?<!\\p{L})${DIGIT_WORD}(?:[ -]${DIGIT_WORD})*`, "giu");
const LETTER_O = /(?<!\p{L})o(?=\d)|(?<=\d)o(?!\p{L})/giu;
const DIALLED = /\d(?:[ .()-]{0,3}\d){2,14}/g;
const DIGIT_GROUP = /\d{3,15}/g;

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

export function numbersSaid(message: string): string[] {
  const text = readable(message);
  return [
    ...phonesIn(text).flatMap(keysOf),
    ...[...(text.match(DIALLED) ?? []), ...(text.match(DIGIT_GROUP) ?? [])].map((run) =>
      nationalDigits(digitsOf(run)),
    ),
  ];
}

export function phoneKeysIn(texts: string[]): string[] {
  return phonesIn(texts.map(readable).join("\n")).flatMap(keysOf);
}

export interface UnknownNumber {
  number: string;
  extension: string | null;
}

export function unknownNumber(texts: string[], known: ReadonlySet<string>): UnknownNumber | null {
  for (const phone of phonesIn(texts.map(readable).join("\n"))) {
    const number = phone.text.trim().replace(/\s+/g, " ");
    const [base, ...extended] = keysOf(phone);
    if (!known.has(base!)) return { number, extension: null };
    const at = extended.findIndex((key) => !known.has(key));
    if (at !== -1) return { number, extension: phone.extensions[at]! };
  }
  return null;
}
