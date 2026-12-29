import type { Doc, Id } from "../_generated/dataModel";
import { appError } from "./errors";
import { isLocalDate } from "./time";
import type { EntrySnapshot, LifeCategory, NowPin, PhoneOnEntry, WallSetting } from "./validators";

const NOW_NUMBERS = 2;

export const NOW_NOTES = 3;

export const MORE_NUMBERS = 2;

export const MAX_PHONE_LENGTH = 32;
const PHONE_DIGITS = { min: 3, max: 15 };
const PHONE_SHAPE = /^(?<number>[\d +\-().]+)(?:(?:ext\.?|x) *\d{1,6})?$/i;

type EntryId = Id<"lifeProfileEntries">;

export interface WallEntry extends PhoneOnEntry {
  id: EntryId;
  category: LifeCategory;
  name: string;
  details: string | null;
  createdAt: number;
}

export interface WallNote {
  id: EntryId | Id<"seniorNotes">;
  line: string;
  full: string;
}

export interface WallCandidate extends WallNote {
  shown: WallSetting;
  createdAt: number;
}

export interface WallNumber {
  id: EntryId;
  name: string;
  phone: string;
}

export interface NowNumber extends WallNumber {
  slot: 1 | 2;
}

export interface Wall {
  notes: WallNote[];
  numbers: NowNumber[];
  moreNumbers: WallNumber[];
}

export interface DayPlan {
  appointments: string[];
  shownVisits: string[];
}

export interface NumberChoice {
  picks: EntryId[];
  slots: (EntryId | null)[];
}

type NumberEntry = WallEntry & { phone: string };

export function cleanPhone(value: string | null | undefined): string | undefined {
  const phone = value?.trim() ?? "";
  if (phone === "") return undefined;
  const number = PHONE_SHAPE.exec(phone)?.groups?.number;
  if (number === undefined) {
    throw appError(
      "invalid",
      "A phone number can hold only digits, spaces, + - ( ) . and an extension of up to 6 digits such as ext 12",
    );
  }
  const digits = number.replace(/\D/g, "").length;
  if (digits < PHONE_DIGITS.min || digits > PHONE_DIGITS.max) {
    throw appError(
      "invalid",
      `A phone number needs ${PHONE_DIGITS.min} to ${PHONE_DIGITS.max} digits`,
    );
  }
  if (phone.length > MAX_PHONE_LENGTH) {
    throw appError("invalid", `Phone number is too long (${MAX_PHONE_LENGTH} at most)`);
  }
  return phone;
}

export function phoneOnEntryOf(
  entry: Pick<Doc<"lifeProfileEntries">, "phone" | "wall" | "nowPin">,
): PhoneOnEntry {
  return {
    phone: entry.phone ?? null,
    wall: entry.wall ?? null,
    nowPin: entry.nowPin ?? null,
  };
}

export function entrySnapshotOf(entry: Doc<"lifeProfileEntries">): EntrySnapshot {
  return {
    ...phoneOnEntryOf(entry),
    category: entry.category,
    name: entry.name,
    details: entry.details ?? null,
  };
}

function requireDate(date: string, label: string): void {
  if (!isLocalDate(date)) throw appError("invalid", `${label} must be a real date, YYYY-MM-DD`);
}

export function requireWallSetting(wall: WallSetting): WallSetting {
  if (wall.show !== "always") requireDate(wall.date, "The display date");
  return wall;
}

export function requireNowPin(pin: NowPin): NowPin {
  requireDate(pin.from, "The first day of a pin");
  if (pin.to === null) return pin;
  requireDate(pin.to, "The last day of a pin");
  if (pin.to < pin.from) throw appError("invalid", "A pin cannot end before it starts");
  return pin;
}

export function isShownOn(wall: WallSetting | null, today: string): boolean {
  if (wall === null) return false;
  switch (wall.show) {
    case "always":
      return true;
    case "until":
      return today <= wall.date;
    case "on":
      return today === wall.date;
  }
}

function isPinnedOn(pin: PhoneOnEntry["nowPin"], today: string): boolean {
  return pin !== null && pin.from <= today && (pin.to === null || today <= pin.to);
}

function sentence(text: string): string {
  return /[.!?:;,\u2026]["'\u201d\u2019)]*$/.test(text) ? text : `${text}.`;
}

export function noteCandidates(entries: WallEntry[], today: string): WallCandidate[] {
  return entries.flatMap((entry): WallCandidate[] => {
    const { id, name, details, wall, createdAt } = entry;
    if (entry.phone !== null || wall === null || !isShownOn(wall, today)) return [];
    const full = [name, ...(details === null ? [] : [details])].map(sentence).join(" ");
    return [{ id, line: sentence(name), full, shown: wall, createdAt }];
  });
}

const SHOW_ORDER: Record<WallSetting["show"], number> = { on: 0, until: 1, always: 2 };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function lastDay(wall: WallSetting): string {
  return wall.show === "until" ? wall.date : "";
}

function compareCandidates(a: WallCandidate, b: WallCandidate): number {
  return (
    SHOW_ORDER[a.shown.show] - SHOW_ORDER[b.shown.show] ||
    compareText(lastDay(a.shown), lastDay(b.shown)) ||
    b.createdAt - a.createdAt ||
    compareText(a.id, b.id)
  );
}

export function plainOrder(notes: WallCandidate[]): WallCandidate[] {
  return [...notes].sort(compareCandidates);
}

function judgedOrder(
  notes: WallCandidate[],
  scoreOf: (note: WallCandidate) => number | null,
): WallCandidate[] {
  const plain = plainOrder(notes);
  const ordered = plain
    .filter((note) => scoreOf(note) !== null)
    .sort((a, b) => (scoreOf(b) ?? 0) - (scoreOf(a) ?? 0));
  for (const note of plain) {
    if (scoreOf(note) !== null) continue;
    const at = ordered.findIndex((other) => compareCandidates(note, other) < 0);
    ordered.splice(at === -1 ? ordered.length : at, 0, note);
  }
  return ordered;
}

const NAME_SUFFIXES = new Set(["md", "np", "phd", "dds"]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['\u2019]s\b/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "")
    .map((word) => (word === "doctor" ? "dr" : word));
}

function doctorPhrases(name: string): string[] {
  const all = words(name.split(",")[0]!).filter((word) => !NAME_SUFFIXES.has(word));
  const titled = all[0] === "dr";
  const own = titled ? all.slice(1) : all;
  const last = own.at(-1);
  if (last === undefined) return [];
  return [`dr ${last}`, ...(titled && own.length === 1 ? [] : [own.join(" ")])];
}

function names(text: string, phrases: string[]): boolean {
  const spaced = ` ${words(text).join(" ")} `;
  return phrases.some((phrase) => spaced.includes(` ${phrase} `));
}

function visitedDoctors(entries: WallEntry[], appointments: string[]): string[][] {
  return entries
    .filter((entry) => entry.category === "doctor")
    .map((entry) => doctorPhrases(entry.name))
    .filter((phrases) => appointments.some((text) => names(text, phrases)));
}

export function orderNotes(
  notes: WallCandidate[],
  scoreOf: (note: WallCandidate) => number | null,
  entries: WallEntry[],
  plan: DayPlan,
): WallCandidate[] {
  const doctors = visitedDoctors(entries, plan.appointments).filter(
    (phrases) => !plan.shownVisits.some((visit) => names(visit, phrases)),
  );
  const forVisit = (note: WallCandidate): boolean =>
    doctors.some((phrases) => names(note.full, phrases));
  const ordered = judgedOrder(notes, scoreOf);
  return [...ordered.filter(forVisit), ...ordered.filter((note) => !forVisit(note))];
}

function kindOrder(entry: WallEntry): number {
  return entry.category === "person" ? 0 : entry.category === "doctor" ? 1 : 2;
}

export function activeNumbers(entries: WallEntry[], today: string): NumberEntry[] {
  return entries
    .filter((entry): entry is NumberEntry => entry.phone !== null && isShownOn(entry.wall, today))
    .sort(
      (a, b) => kindOrder(a) - kindOrder(b) || a.createdAt - b.createdAt || compareText(a.id, b.id),
    );
}

function dayPicks(numbers: NumberEntry[], kept: readonly EntryId[]): EntryId[] {
  const picks = numbers.filter((entry) => kept.includes(entry.id));
  const next = (): NumberEntry | undefined => {
    const left = numbers.filter((entry) => !picks.includes(entry));
    const missing = (["person", "doctor"] as const).filter(
      (category) => !picks.some((entry) => entry.category === category),
    );
    for (const category of missing) {
      const found = left.find((entry) => entry.category === category);
      if (found !== undefined) return found;
    }
    return left[0];
  };
  while (picks.length < NOW_NUMBERS) {
    const entry = next();
    if (entry === undefined) break;
    picks.push(entry);
  }
  return numbers.filter((entry) => picks.includes(entry)).map((entry) => entry.id);
}

function newestPins(numbers: NumberEntry[], today: string): EntryId[] {
  return numbers
    .filter((entry) => isPinnedOn(entry.nowPin, today))
    .sort(
      (a, b) => (b.nowPin?.pinnedAt ?? 0) - (a.nowPin?.pinnedAt ?? 0) || compareText(a.id, b.id),
    )
    .slice(0, NOW_NUMBERS)
    .map((entry) => entry.id);
}

export function chooseNumbers(
  numbers: NumberEntry[],
  stored: (NumberChoice & { localDate: string }) | null,
  today: string,
): NumberChoice {
  const picks = dayPicks(numbers, stored?.localDate === today ? stored.picks : []);
  const pins = newestPins(numbers, today);
  const shown = [...pins, ...picks.filter((id) => !pins.includes(id))].slice(0, NOW_NUMBERS);
  const slots = Array.from({ length: NOW_NUMBERS }, (_, i): EntryId | null => {
    const before = stored?.slots[i] ?? null;
    return before !== null && shown.includes(before) ? before : null;
  });
  for (const id of shown) {
    if (!slots.includes(id)) slots[slots.indexOf(null)] = id;
  }
  return { picks, slots };
}

function numberView({ id, name, phone }: NumberEntry): WallNumber {
  return { id, name, phone };
}

export function placeNumbers(
  numbers: NumberEntry[],
  { slots }: NumberChoice,
): Pick<Wall, "numbers" | "moreNumbers"> {
  const inSlot = (slot: 1 | 2): NowNumber[] => {
    const entry = numbers.find((n) => n.id === slots[slot - 1]);
    return entry === undefined ? [] : [{ ...numberView(entry), slot }];
  };
  return {
    numbers: [...inSlot(1), ...inSlot(2)],
    moreNumbers: numbers.filter((n) => !slots.includes(n.id)).map(numberView),
  };
}

export type WallPlace = "now_page" | "good_to_know_page" | "no_room";

export function wallPlaces({ notes, numbers, moreNumbers }: Wall): Map<string, WallPlace> {
  return new Map<string, WallPlace>([
    ...notes.map(({ id }, i) => [id, i < NOW_NOTES ? "now_page" : "good_to_know_page"] as const),
    ...numbers.map(({ id }) => [id, "now_page"] as const),
    ...moreNumbers.map(
      ({ id }, i) => [id, i < MORE_NUMBERS ? "good_to_know_page" : "no_room"] as const,
    ),
  ]);
}

export function isBareWall(wall: Wall): boolean {
  return wall.notes.length + wall.numbers.length + wall.moreNumbers.length === 0;
}
