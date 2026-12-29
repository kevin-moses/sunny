const DIALLING = /[\p{Nd}\s\p{Cf}\p{Pd}\u2212.()/+_~*\u00b7\u2022]+/gu;
const FOREIGN_START = /^(?:\+|0[01])/;
export const MAX_NATIONAL_DIGITS = 11;
const MAX_PREFIX_DIGITS = 5;
const THROUGH_LAST_DIGIT = /^.*\p{Nd}/su;

const EXTENSION_WORD = String.raw`(?:extension|extn|ext)(?!\p{L})`;
const EXTENSION = new RegExp(
  [
    String.raw`^(?:\s*[,;.(\[\p{Pd}]*\s*${EXTENSION_WORD}|[^\S\r\n]*[,;(\[]*[^\S\r\n]*[x#])`,
    String.raw`[^\S\r\n]*[.:#]*[^\S\r\n]*(?<digits>[0-9]{1,6})`,
    String.raw`(?![\p{L}\p{N}]|[\p{Pd}./][\p{L}\p{N}]|\s*(?:/|&|or\b|and\b|to\b)\s*\p{N})`,
  ].join(""),
  "iu",
);
const LIKE_AN_EXTENSION = new RegExp(
  [
    String.raw`^\s*[,;.(\[\p{Pd}]*\s*${EXTENSION_WORD}`,
    String.raw`^[^\p{N}\r\n]{0,30}(?<!\p{L})(?:${EXTENSION_WORD}|(?:option|press)(?!\p{L}))`,
    String.raw`^[^\S\r\n]*[,;(\[]*[^\S\r\n]*(?:#|x[^\S\r\n.:]*\p{N}|,+\p{N})`,
  ].join("|"),
  "iu",
);
const EXTENSION_WINDOW = 80;

const STORED_EXTENSION = /^(?<base>.*?)\s*(?:extension|extn|ext|x|#)\s*[.:]*\s*(?<digits>\d+)\s*$/i;

export interface NumberRun {
  text: string;
  before: string;
  after: string;
  extension: string | null;
  extensionUnclear: boolean;
}

function characterBefore(text: string, at: number): string {
  return [...text.slice(Math.max(0, at - 2), at)].at(-1) ?? "";
}

function extensionAfter(rest: string): Pick<NumberRun, "after" | "extension" | "extensionUnclear"> {
  const found = EXTENSION.exec(rest);
  if (found !== null) {
    return { after: "", extension: found.groups?.digits ?? null, extensionUnclear: false };
  }
  return { after: rest, extension: null, extensionUnclear: LIKE_AN_EXTENSION.test(rest) };
}

interface Piece {
  text: string;
  at: number;
}

function fromFirstDigit({ text, at }: Piece): Piece | null {
  const upToEnd = THROUGH_LAST_DIGIT.exec(text)?.[0];
  if (upToEnd === undefined) return null;
  const digitAt = upToEnd.search(/\p{Nd}/u);
  const plusAt = upToEnd.lastIndexOf("+", digitAt);
  const start = plusAt !== -1 ? plusAt : upToEnd[digitAt - 1] === "(" ? digitAt - 1 : digitAt;
  return { text: upToEnd.slice(start), at: at + start };
}

function isLonePrefix(text: string): boolean {
  return FOREIGN_START.test(text) && digitsOf(text).length <= MAX_PREFIX_DIGITS;
}

function linePieces({ text, at }: Piece): Piece[] {
  const pieces: Piece[] = [];
  let lineAt = at;
  for (const line of text.split("\n")) {
    const last = pieces.at(-1);
    const piece = fromFirstDigit({ text: line, at: lineAt });
    if (last !== undefined && isLonePrefix(last.text)) {
      last.text = text.slice(last.at - at, lineAt - at + line.length);
    } else if (piece !== null) {
      pieces.push(piece);
    }
    lineAt += line.length + 1;
  }
  return pieces.flatMap((piece) => fromFirstDigit(piece) ?? []);
}

export function numberRuns(text: string): NumberRun[] {
  return [...text.matchAll(DIALLING)]
    .flatMap((match) => linePieces({ text: match[0], at: match.index }))
    .map((piece) => {
      const end = piece.at + piece.text.length;
      return {
        text: piece.text,
        before: characterBefore(text, piece.at),
        ...extensionAfter(text.slice(end, end + EXTENSION_WINDOW)),
      };
    });
}

export function digitsOf(text: string): string {
  return text.replace(/\P{Nd}/gu, "");
}

function hasCountryCode(digits: string): boolean {
  return digits.length === MAX_NATIONAL_DIGITS && digits.startsWith("1");
}

export function isNationalLength(digits: string): boolean {
  return digits.length === MAX_NATIONAL_DIGITS - 1 || hasCountryCode(digits);
}

export function keyOf(number: string, extension: string | null): string {
  const digits = digitsOf(number);
  const national = hasCountryCode(digits);
  const foreign = /^[\s(]*\+/.test(number) && !national;
  const base = national ? digits.slice(1) : foreign ? `+${digits}` : digits;
  return extension === null ? base : `${base} ext ${extension}`;
}

export function runKey({ text, extension }: Pick<NumberRun, "text" | "extension">): string {
  return keyOf(text, extension);
}

export function phoneKey(phone: string): string {
  const { base, digits } = STORED_EXTENSION.exec(phone)?.groups ?? {};
  return keyOf(base ?? phone, digits ?? null);
}
