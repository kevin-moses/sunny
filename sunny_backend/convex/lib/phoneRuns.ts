const REMOVED = "\u00a7";
const MARK = String.raw`[^\p{L}\p{N}$\u20ac\u00a3%${REMOVED}]`;
const DIAL_MARK = String.raw`[^\p{L}\p{N}$\u20ac\u00a3%${REMOVED},;:]`;
const GAP = String.raw`(?:${MARK}|(?<!\p{L})(?:then|dash|hyphen|dot|point)(?!\p{L})){1,6}`;
const ALONE = String.raw`(?<![\p{N}$\u20ac\u00a3])`;

const MONTH = String.raw`(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*`;
const PLACE = String.raw`(?:room|rm|apt|apartment|suite|ste|unit|floor|bus|route|exit|gate|train|track|channel)`;
const RECORD = String.raw`(?:rx|prescription|order|confirmation|reference|mrn|account|invoice|tracking|policy|claim|case|member|serial|ticket|flight)`;
const NOT_A_PHONE = new RegExp(
  [
    String.raw`(?<![\p{N}/.-])(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}([/.-])\d{1,2}\1(?:\d{4}|\d{2}))(?![/.-]?\p{N})`,
    String.raw`(?<![\p{N}/.-])\d{1,2}/\d{1,2}(?![/.-]?\p{N})`,
    String.raw`(?<!\p{N})\d{1,2}(?::\d{2}(?!\p{N})(?: ?[ap]\.?m(?!\p{L}))?| ?[ap]\.?m(?!\p{L}))`,
    String.raw`(?<=(?<!\p{L})[A-Z]{2} )\d{5}(?: ?- ?\d{4})?(?![-.]?\p{N})`,
    String.raw`(?<!\p{L})${MONTH}\.? \d{1,2}(?!-?\p{N})`,
    String.raw`(?<!\p{L})${PLACE}\.? ?#? ?\d{1,4}(?!-?\p{N})`,
    String.raw`(?<!\p{L})${RECORD}(?: (?:number|no|id))?[ .:#]{0,3}(?!\d{3}\D{1,4}\d{3}\D{1,4}\d{4})\d+(?:-\d+)*`,
  ].join("|"),
  "giu",
);

const SEPARATED = String.raw`(?:\(\d{3}\)(?:${GAP})?|\d{3}${GAP})\d{3}${GAP}\d{4}`;
const COMPACT = String.raw`[2-9]\d{2}(?:${GAP})?[2-9]\d{6}(?!-\p{N})`;
const NATIONAL = String.raw`(?:(?:\+ ?)?1(?:${GAP})?)?(?:${SEPARATED}|${COMPACT})(?!\p{N})`;
const LOCAL = String.raw`(?<!\p{N}[-.])[2-9]\d{2}(?: ?- ?|[ .])\d{4}(?!-?\p{N})`;
const FOREIGN_START = String.raw`(?:\+ ?\(?\d|0(?:0|11)${DIAL_MARK}{0,4}\d(?:${DIAL_MARK}{0,4}\d){2})`;
const FOREIGN = [
  String.raw`${FOREIGN_START}(?:${DIAL_MARK}{0,4}\d){5}`,
  String.raw`(?:(?!\s+${NATIONAL})${DIAL_MARK}{0,4}\d){1,9}(?!\p{N})`,
].join("");
const SPELLED = String.raw`\d(?:${MARK}{1,2}\d){9,10}(?!\p{N})`;
const AMOUNT_AFTER = String.raw`(?! ?(?:mg|mcg|ml|iu|units?|steps|tablets?|calories)(?!\p{L}))`;
const PHONE = new RegExp(
  `${ALONE}(?:${NATIONAL}|${LOCAL}|${FOREIGN}|${SPELLED})${AMOUNT_AFTER}`,
  "gu",
);

const TOLL_FREE = String.raw`\(?8(?:00|33|44|55|66|77|88)\)?`;
const VANITY = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}])(?:1-${TOLL_FREE}[ .-](?:[A-Za-z0-9]-?){7,10}`,
    String.raw`(?:1[ .-]?)?${TOLL_FREE}[ .-](?:[A-Z0-9][ -]?){7,10})(?![\p{L}\p{N}])`,
  ].join("|"),
  "gu",
);
const KEYPAD = "22233344455566677778889999";

const EXTENSION_WORD = String.raw`(?:extension|extn|ext)(?!\p{L})`;
const EXTENSIONS = new RegExp(
  [
    String.raw`^(?:\s*[,;.(\[\p{Pd}]*\s*${EXTENSION_WORD}| *[,;(\[]* *(?:x|#(?! ?\d(?!\d))))[ .:#]*`,
    String.raw`(?<list>\d{1,6}(?!\p{N})(?: ?(?:or|and|to|&|/|\p{Pd}) ?\d{1,6}(?![-.]?\p{N}))*)(?!\p{L})`,
  ].join(""),
  "iu",
);
const CHOICE_AFTER = new RegExp(
  [
    String.raw`^\s*[,;.(\[\p{Pd}]*\s*${EXTENSION_WORD}`,
    String.raw`^[^\p{N}\n]{0,30}(?<!\p{L})(?:${EXTENSION_WORD}|(?:option|press|dial)(?!\p{L}))`,
    String.raw`^ *(?:[,;(\[]* *#|x[ .:]*\p{N}|,{2,} *\p{N})`,
  ].join("|"),
  "iu",
);
const TAIL_WINDOW = 80;

export interface FoundPhone {
  text: string;
  base: string;
  extensions: string[];
  choiceUnclear: boolean;
  before: string;
  after: string;
}

export function digitsOf(text: string): string {
  return text.replace(/\D/g, "");
}

export function nationalDigits(digits: string): string {
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

const WHOLE_NATIONAL = new RegExp(`^${NATIONAL}$`, "u");

function baseOf(number: string): string {
  const dialled = number.replace(/^(?:\+|0(?:0|11))[^\d(]*/, "");
  const digits = nationalDigits(digitsOf(dialled));
  return dialled === number || WHOLE_NATIONAL.test(dialled) ? digits : `+${digits}`;
}

function vanityBase(text: string): string {
  const dialled = text
    .toLowerCase()
    .replace(/[a-z]/g, (letter) => KEYPAD[letter.charCodeAt(0) - 97]!);
  return nationalDigits(digitsOf(dialled)).slice(0, 10);
}

function extensionKey(base: string, extension: string): string {
  return `${base} ext ${extension}`;
}

export function keysOf({ base, extensions }: FoundPhone): string[] {
  return [base, ...extensions.map((extension) => extensionKey(base, extension))];
}

function characterBefore(text: string, at: number): string {
  return [...text.slice(Math.max(0, at - 2), at)].at(-1) ?? "";
}

function found(source: string, text: string, at: number, base: string): FoundPhone {
  const end = at + text.length;
  const rest = source.slice(end, end + TAIL_WINDOW);
  const extension = EXTENSIONS.exec(rest);
  return {
    text,
    base,
    extensions: extension?.groups?.list?.match(/\d+/g) ?? [],
    choiceUnclear: extension === null && CHOICE_AFTER.test(rest),
    before: characterBefore(source, at),
    after: extension === null ? rest : rest.slice(extension[0].length),
  };
}

export function phonesIn(text: string): FoundPhone[] {
  const source = text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(NOT_A_PHONE, REMOVED);
  return [
    ...Array.from(source.matchAll(PHONE), (m) => found(source, m[0], m.index, baseOf(m[0]))),
    ...Array.from(source.matchAll(VANITY), (m) => found(source, m[0], m.index, vanityBase(m[0]))),
  ];
}

export function phoneKey(phone: string): string {
  const [first] = phonesIn(phone);
  if (first !== undefined && first.extensions.length <= 1) {
    const [extension = ""] = first.extensions;
    if (digitsOf(phone) === digitsOf(first.text) + extension) return keysOf(first).at(-1)!;
  }
  const [, number = phone, extension] = /^(.*?)\s*(?:ext\.?|x)\s*(\d+)\s*$/i.exec(phone) ?? [];
  const base = nationalDigits(digitsOf(number));
  return extension === undefined ? base : extensionKey(base, extension);
}
