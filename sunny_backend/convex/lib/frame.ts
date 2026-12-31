import type { ComingUpVisit } from "./comingUp";
import { canonicalJson, fnv1a64 } from "./contentHash";
import type { DeviceState, ItemType, NextItem, NowTask, TodayRow } from "./deviceState";
import { nextUpTail } from "./deviceWording";
import {
  drawnLabel,
  drawnLeaving,
  drawnOrNull,
  drawnStep,
  dueNowTask,
  nowPageOf,
  taskLead,
} from "./nowPage";
import type { NowPage } from "./nowPage";
import type { LeavingCard } from "./leaving";
import type { FrameIcon } from "./frameIcons";
import { drawIcon } from "./frameIcons";
import { Canvas } from "./frameRaster";
import type { Frame, Paint, Screen } from "./frameRaster";
import { breakLines, cleanText, clipAtWord, drawLine, fitText, measure, scaled } from "./frameText";
import type { FaceName, Lines, TextStyle } from "./frameText";
import type { CarouselPage } from "./validators";
import { MORE_NUMBERS, NOW_NOTES } from "./wall";
import type { NowNumber, Wall, WallNumber } from "./wall";

export type { Frame, Screen } from "./frameRaster";

export const FRAME_RENDERER_VERSION = 7;

export const DEFAULT_SCREEN: Screen = { width: 960, height: 680, greys: 4 };

const CANVAS = { width: 1194, height: 834 };

const MIN_TEXT_PX = 12;

const TAB_SEPARATOR = "  ·  ";

const MAX_PROGRESS_BOXES = 5;

const AHEAD_SCALE = 1.25;

const LEAVING_SCALE = { step: 0.05, smallest: 0.6 };

const STRIP_LEAD = "Going out?";
const STRIP_ITEMS = "Wallet · Keys · Glasses · Phone";

const STYLES = {
  header: ["serifBold", 72, 105],
  date: ["serifMedium", 32, 120],
  tab: ["extraBold", 30, 120],
  heading: ["bold", 30, 120],
  numbersHeading: ["bold", 30, 107],
  taskTitle: ["extraBold", 72, 110],
  stepTitle: ["extraBold", 64, 110],
  clearTitle: ["extraBold", 56, 115],
  outingTitle: ["extraBold", 56, 107],
  direction: ["semiBold", 36, 120],
  driver: ["bold", 40, 120],
  taskDetail: ["regular", 40, 120],
  stepCounter: ["bold", 34, 120],
  nextLine: ["extraBold", 40, 120],
  note: ["serifMedium", 34, 118],
  visitDay: ["bold", 32, 120],
  visit: ["semiBold", 32, 113],
  visitPlace: ["regular", 30, 113],
  numberName: ["semiBold", 32, 113],
  phoneNumber: ["extraBold", 48, 108],
  rowTime: ["bold", 34, 120],
  rowLabel: ["semiBold", 36, 120],
  rowLabelNow: ["extraBold", 36, 120],
  stripLead: ["extraBold", 30, 130],
  stripItems: ["medium", 30, 130],
} as const satisfies Record<string, readonly [FaceName, number, number]>;

type StyleName = keyof typeof STYLES;

const MIN_SCALE = MIN_TEXT_PX / Math.min(...Object.values(STYLES).map(([, points]) => points));

export const DRAWABLE_SCREEN = {
  minWidth: Math.ceil(CANVAS.width * MIN_SCALE),
  minHeight: Math.ceil(CANVAS.height * MIN_SCALE),
  maxWidth: 2048,
  maxHeight: 2048,
};

export type NowView =
  | { kind: "clear"; allDone: boolean }
  | {
      kind: "task";
      tab: string;
      label: string;
      icon: FrameIcon | null;
      pillDescription: string | null;
    }
  | {
      kind: "steps";
      tab: string;
      steps: string[];
      step: number;
    }
  | LeavingView;

interface LeavingView {
  kind: "leaving";
  tab: string;
  title: string;
  clock: string | null;
  driver: string | null;
  directions: string[];
  place: string | null;
}

export interface FrameNext {
  title: string;
  tail: string;
}

export interface FrameRow {
  time: string;
  label: string;
  mark: TodayRow["mark"] | "later";
}

interface FrameNumber {
  slot: 1 | 2;
  name: string;
  phone: string;
}

interface FrameNote {
  line: string;
  full: string;
}

export type FrameModel = {
  header: string;
  date: string;
} & (
  | {
      page: "now";
      now: NowView;
      next: FrameNext | null;
      notes: FrameNote[];
      numbers: FrameNumber[];
      comingUp: ComingUpVisit[];
    }
  | { page: "today"; rows: FrameRow[]; hidden: number }
  | { page: "know"; notes: FrameNote[]; numbers: FrameNumber[]; moreNumbers: FrameNumber[] }
  | { page: "ahead"; comingUp: ComingUpVisit[] }
);

function taskView(state: DeviceState, task: NowTask): NowView {
  const label = drawnLabel(task.label, task.type);
  const lead = taskLead(state, task);
  if (task.steps !== null) {
    const steps = task.steps.map(drawnStep);
    return {
      kind: "steps",
      tab: `${lead}${TAB_SEPARATOR}${label}`,
      steps,
      step: task.step?.index ?? 0,
    };
  }
  return {
    kind: "task",
    tab: `${lead}${TAB_SEPARATOR}${task.time}`,
    label,
    icon: task.overdue ? null : task.icon,
    pillDescription: drawnOrNull(task.pillDescription),
  };
}

function leavingView(card: LeavingCard): NowView {
  const { label, time, leaveAt, driver, place, directions } = drawnLeaving(card);
  const outing = directions.length > 0;
  return {
    kind: "leaving",
    tab: `Leave at ${leaveAt}`,
    title: label,
    clock: outing ? null : `at ${time}`,
    driver: driver === null ? null : `${driver} is driving`,
    directions: directions.map((line, i) => `${i + 1}. ${line}`),
    place: outing ? null : place,
  };
}

function nowView(state: DeviceState): NowView {
  const task = dueNowTask(state);
  if (task !== null) return taskView(state, task);
  if (state.leaving !== null) return leavingView(state.leaving);
  return { kind: "clear", allDone: state.now.allDone };
}

function nextView(next: NextItem): FrameNext {
  return { title: drawnLabel(next.title, next.type), tail: nextUpTail(next.day, next.clock) };
}

function numberView({ name, phone, slot }: NowNumber): FrameNumber {
  return { slot, name, phone };
}

function moreNumberViews(numbers: WallNumber[]): FrameNumber[] {
  return numbers
    .slice(0, MORE_NUMBERS)
    .map((number, i) => numberView({ ...number, slot: i === 0 ? 1 : 2 }));
}

function comingUpView(visit: ComingUpVisit): ComingUpVisit {
  return {
    ...visit,
    label: drawnLabel(visit.label, "event"),
    place: drawnOrNull(visit.place),
  };
}

export function buildFrameModel(state: DeviceState, page: CarouselPage): FrameModel {
  const header = { header: cleanText(state.header), date: cleanText(state.fullDate) };
  const task = dueNowTask(state);
  if (page === "today") {
    const nowMark = task === null ? "none" : taskLead(state, task) === "Later" ? "later" : "now";
    const rows = state.rows.map((r): FrameRow => ({
      time: r.time,
      label: drawnLabel(r.label, r.type),
      mark: r.mark === "now" ? nowMark : r.mark,
    }));
    return { ...header, page, rows, hidden: state.rowsHidden };
  }
  const visits = state.comingUp.map(comingUpView);
  if (page === "ahead") return { ...header, page, comingUp: visits };
  const notes = state.wall.notes.map(({ line, full }) => ({ line, full }));
  const numbers = state.wall.numbers.map(numberView);
  if (page === "know") {
    return {
      ...header,
      page,
      notes,
      numbers,
      moreNumbers: moreNumberViews(state.wall.moreNumbers),
    };
  }
  return {
    ...header,
    page,
    now: nowView(state),
    next: state.nextUpAfterDue === null ? null : nextView(state.nextUpAfterDue),
    notes: notes.slice(0, NOW_NOTES),
    numbers,
    comingUp: state.tuning.carousel.pages.includes("ahead") ? [] : visits,
  };
}

export function modelVersion(model: FrameModel): string {
  return fnv1a64(canonicalJson({ renderer: FRAME_RENDERER_VERSION, model }));
}

export type FrameFormat = "png" | "packed";

export function frameEtag(
  model: FrameModel,
  screen: Screen,
  format: FrameFormat,
  renderer: number = FRAME_RENDERER_VERSION,
): string {
  const { width, height, greys } = screen;
  return fnv1a64(canonicalJson({ renderer, model, screen: { width, height, greys }, format }));
}

class Ruler {
  readonly scale: number;

  constructor(screen: Screen) {
    this.scale = Math.min(screen.width / CANVAS.width, screen.height / CANVAS.height);
  }

  u(points: number): number {
    return points * this.scale;
  }

  line(points: number): number {
    return Math.max(1, Math.round(points * this.scale));
  }

  text(name: StyleName): TextStyle {
    const [face, points, percent] = STYLES[name];
    const lineHeight = Math.round((points * percent) / 100);
    const size = points * this.scale;
    return { face, size, lineHeight: (lineHeight * size) / points };
  }
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Ctx {
  canvas: Canvas;
  r: Ruler;
}

function drawLines(
  ctx: Ctx,
  lines: string[],
  style: TextStyle,
  x: number,
  top: number,
  paint: Paint,
): number {
  lines.forEach((text, i) =>
    drawLine(ctx.canvas, text, style, x, top + i * style.lineHeight, paint),
  );
  return lines.length * style.lineHeight;
}

function oneLineIn(text: string, style: TextStyle, width: number): string {
  return breakLines(text, style, width, 1).lines[0] ?? "";
}

function drawHeader(ctx: Ctx, model: FrameModel, area: Rect): void {
  const { r } = ctx;
  const header = r.text("header");
  const date = r.text("date");
  let y = area.y;
  drawLine(ctx.canvas, oneLineIn(model.header, header, area.w), header, area.x, y, "ink");
  y += header.lineHeight + r.u(6);
  drawLine(ctx.canvas, oneLineIn(model.date, date, area.w), date, area.x, y, "ink");
  y += date.lineHeight + r.u(24);
  ctx.canvas.fillRect(area.x, y, area.w, r.line(6), "ink");
}

function drawStrip(ctx: Ctx, top: number, padX: number): void {
  const { canvas, r } = ctx;
  const rule = r.line(3);
  canvas.fillRect(0, top, canvas.width, rule, "ink");
  const lead = r.text("stripLead");
  const items = r.text("stripItems");
  const middle = (top + rule + canvas.height) / 2;
  const icon = r.u(40);
  drawIcon(canvas, "walk", padX, middle - icon / 2, icon, "ink");
  let x = padX + icon + r.u(16);
  x += drawLine(canvas, STRIP_LEAD, lead, x, middle - lead.lineHeight / 2, "ink");
  x += r.u(16);
  const room = canvas.width - padX - x;
  drawLine(
    canvas,
    oneLineIn(STRIP_ITEMS, items, room),
    items,
    x,
    middle - items.lineHeight / 2,
    "ink",
  );
}

function nextBlockTop(r: Ruler, inner: Rect): number {
  const height =
    r.line(3) + r.u(16) + r.text("heading").lineHeight + r.u(2) + r.text("nextLine").lineHeight;
  return inner.y + inner.h - height;
}

function contentArea(r: Ruler, inner: Rect, next: FrameNext | null): Rect {
  if (next === null) return inner;
  return { ...inner, h: nextBlockTop(r, inner) - r.u(24) - inner.y };
}

function drawNextBlock(ctx: Ctx, next: FrameNext, inner: Rect): void {
  const { canvas, r } = ctx;
  const heading = r.text("heading");
  const style = r.text("nextLine");
  let y = nextBlockTop(r, inner);
  canvas.fillRect(inner.x, y, inner.w, r.line(3), "ink");
  y += r.line(3) + r.u(16);
  drawLine(canvas, "Next up", heading, inner.x, y, "ink");
  y += heading.lineHeight + r.u(2);
  const title = clipAtWord(next.title, style, inner.w - measure(next.tail, style));
  drawLine(canvas, `${title}${next.tail}`, style, inner.x, y, "ink");
}

function fitTitle(
  text: string,
  style: TextStyle,
  minScale: number,
  maxWidth: number,
  maxLines: number,
  maxHeight: number,
): { style: TextStyle } & Lines {
  const fitted = fitText(text, style, minScale, maxWidth, maxLines);
  if (fitted.lines.length * fitted.style.lineHeight <= maxHeight) return fitted;
  const floor = Math.min(1, MIN_TEXT_PX / style.size);
  for (let step = 0; ; step += 1) {
    const scale = Math.max(floor, minScale - step * 0.05);
    const sized = scaled(style, scale);
    const lines = Math.max(1, Math.min(maxLines, Math.floor(maxHeight / sized.lineHeight)));
    const broken = breakLines(text, sized, maxWidth, lines);
    const fits = broken.lines.length * sized.lineHeight <= maxHeight;
    if ((fits && !broken.truncated) || scale <= floor) return { style: sized, ...broken };
  }
}

function drawTaskContent(ctx: Ctx, card: Extract<NowView, { kind: "task" }>, area: Rect): void {
  const { canvas, r } = ctx;
  const room = area.h;
  const detail = r.text("taskDetail");
  const titleStyle = r.text("taskTitle");
  const first = fitText(card.label, titleStyle, 0.7, area.w, 2);
  const pillAll =
    card.pillDescription === null
      ? 0
      : breakLines(card.pillDescription, detail, area.w, 2).lines.length;
  const stackHeight = (icon: boolean, pillLines: number, titleHeight: number): number =>
    (icon ? r.u(64) + r.u(12) : 0) +
    titleHeight +
    (pillLines > 0 ? r.u(12) + pillLines * detail.lineHeight : 0);
  const firstHeight = first.lines.length * first.style.lineHeight;
  const showIcon = card.icon !== null && stackHeight(true, pillAll, firstHeight) <= room;
  const pillLines = [pillAll, Math.min(1, pillAll), 0].find(
    (lines) => stackHeight(showIcon, lines, firstHeight) <= room,
  );
  const title =
    pillLines === undefined
      ? fitTitle(card.label, titleStyle, 0.7, area.w, 2, room - stackHeight(showIcon, 0, 0))
      : first;
  let y = area.y;
  if (showIcon && card.icon !== null) {
    drawIcon(canvas, card.icon, area.x, y, r.u(64), "ink");
    y += r.u(64) + r.u(12);
  }
  y += drawLines(ctx, title.lines, title.style, area.x, y, "ink");
  if (card.pillDescription !== null && pillLines !== undefined && pillLines > 0) {
    const pill = breakLines(card.pillDescription, detail, area.w, pillLines);
    drawLines(ctx, pill.lines, detail, area.x, y + r.u(12), "ink");
  }
}

function drawStepContent(ctx: Ctx, card: Extract<NowView, { kind: "steps" }>, area: Rect): void {
  const { steps, step } = card;
  const { canvas, r } = ctx;
  const counterStyle = r.text("stepCounter");
  const boxSize = r.u(52);
  const showBoxes = steps.length <= MAX_PROGRESS_BOXES;
  const rowHeight = showBoxes ? boxSize : counterStyle.lineHeight;
  let x = area.x;
  if (showBoxes) {
    const by = Math.round(area.y);
    const size = Math.round(boxSize);
    steps.forEach((_, i) => {
      const bx = Math.round(x);
      if (i < step) {
        canvas.fillRect(bx, by, size, size, "ink");
        const check = r.u(32);
        drawIcon(
          canvas,
          "checkmark",
          bx + (size - check) / 2,
          by + (size - check) / 2,
          check,
          "paper",
          "ink",
        );
      } else {
        canvas.strokeRect(bx, by, size, size, r.line(i === step ? 6 : 3), "ink");
      }
      x += boxSize + r.u(12);
    });
  }
  const counter = `Step ${step + 1} of ${steps.length}`;
  drawLine(
    canvas,
    counter,
    counterStyle,
    x,
    area.y + (rowHeight - counterStyle.lineHeight) / 2,
    "ink",
  );
  const titleTop = area.y + rowHeight + r.u(12) + r.u(12);
  const room = area.y + area.h - titleTop;
  const title = fitTitle(steps[step] ?? "", r.text("stepTitle"), 0.7, area.w, 3, room);
  drawLines(ctx, title.lines, title.style, area.x, titleTop, "ink");
}

function drawClearContent(ctx: Ctx, allDone: boolean, area: Rect): void {
  const { canvas, r } = ctx;
  let y = area.y;
  if (allDone) {
    drawIcon(canvas, "checkmark", area.x, y, r.u(64), "ink");
    y += r.u(64) + r.u(12);
  }
  const style = r.text("clearTitle");
  const text = allDone ? "Everything is done." : "Nothing to do right now.";
  const lines = Math.max(1, Math.floor((area.y + area.h - y) / style.lineHeight));
  drawLines(ctx, breakLines(text, style, area.w, lines).lines, style, area.x, y, "ink");
}

interface ColumnBlock extends Lines {
  style: TextStyle;
  gap: number;
}

interface LeavingBlock extends ColumnBlock {
  mustFit: boolean;
}

function visitTitle(
  title: string,
  clock: string,
  style: TextStyle,
  width: number,
  maxLines: number,
): Lines {
  const name = breakLines(title, style, width, maxLines);
  const last = `${name.lines.at(-1) ?? ""} ${clock}`;
  const lines =
    measure(last, style) <= width ? [...name.lines.slice(0, -1), last] : [...name.lines, clock];
  return { lines, truncated: name.truncated };
}

function leavingBlocks(
  r: Ruler,
  card: LeavingView,
  width: number,
  scale: number,
  titleLines: number,
  mostLines: number,
): LeavingBlock[] {
  const styleOf = (name: StyleName): TextStyle => scaled(r.text(name), scale);
  const gap = r.u(card.clock === null ? 14 : 8) * scale;
  const block = (text: string, style: TextStyle, maxLines: number): LeavingBlock => ({
    style,
    gap,
    mustFit: true,
    ...breakLines(text, style, width, maxLines),
  });
  const titleStyle = styleOf(card.clock === null ? "outingTitle" : "stepTitle");
  const title: LeavingBlock =
    card.clock === null
      ? { ...fitText(card.title, titleStyle, 0.7, width, titleLines), gap: 0, mustFit: false }
      : {
          style: titleStyle,
          gap: 0,
          mustFit: false,
          ...visitTitle(card.title, card.clock, titleStyle, width, titleLines),
        };
  return [
    title,
    ...(card.driver === null ? [] : [block(card.driver, styleOf("driver"), mostLines)]),
    ...card.directions.map((line) => block(line, styleOf("direction"), mostLines)),
    ...(card.place === null
      ? []
      : [{ ...block(card.place, styleOf("taskDetail"), Math.min(3, mostLines)), mustFit: false }]),
  ];
}

function blocksHeight(blocks: ColumnBlock[]): number {
  return blocks.reduce((sum, b) => sum + b.gap + b.lines.length * b.style.lineHeight, 0);
}

function drawBlocks(ctx: Ctx, blocks: ColumnBlock[], area: Rect): void {
  let y = area.y;
  for (const { lines, style, gap } of blocks) {
    y += gap;
    y += drawLines(ctx, lines, style, area.x, y, "ink");
  }
}

function fitLeaving(
  r: Ruler,
  card: LeavingView,
  area: Rect,
  minScale: number,
  titleLines: number,
): LeavingBlock[] | null {
  for (let step = 0; ; step += 1) {
    const scale = Math.max(minScale, 1 - step * LEAVING_SCALE.step);
    const blocks = leavingBlocks(r, card, area.w, scale, titleLines, Infinity);
    const whole = blocks.every((b) => !b.mustFit || !b.truncated);
    if (whole && blocksHeight(blocks) <= area.h) return blocks;
    if (scale === minScale) return null;
  }
}

function leavingArea(r: Ruler, card: LeavingView, next: FrameNext | null, inner: Rect): Rect {
  const area = contentArea(r, inner, next);
  if (card.clock === null) return area;
  return { ...area, y: area.y - r.u(12), h: area.h + r.u(16) };
}

function fitBesideNext(
  r: Ruler,
  card: LeavingView,
  next: FrameNext,
  inner: Rect,
): LeavingBlock[] | null {
  return fitLeaving(r, card, leavingArea(r, card, next, inner), 1, 2);
}

function drawLeavingBody(ctx: Ctx, card: LeavingView, next: FrameNext | null, inner: Rect): void {
  const { r } = ctx;
  const beside = next === null ? null : fitBesideNext(r, card, next, inner);
  const floor = Math.max(LEAVING_SCALE.smallest, MIN_TEXT_PX / r.text("direction").size);
  const area = leavingArea(r, card, null, inner);
  const blocks =
    beside ??
    fitLeaving(r, card, area, floor, 2) ??
    fitLeaving(r, card, area, floor, 1) ??
    leavingBlocks(r, card, area.w, floor, 1, 1);
  drawBlocks(ctx, blocks, area);
  if (next !== null && beside !== null) drawNextBlock(ctx, next, inner);
}

function drawTab(
  ctx: Ctx,
  text: string,
  x: number,
  top: number,
  padY: number,
  padX: number,
  maxWidth: number,
): Rect {
  const { canvas, r } = ctx;
  const style = r.text("tab");
  const words = oneLineIn(text, style, maxWidth - 2 * r.u(padX));
  const size = tabSize(ctx, words, padY, padX);
  const w = Math.min(maxWidth, size.w);
  canvas.fillRect(x, top, w, size.h, "ink");
  drawLine(canvas, words, style, x + r.u(padX), top + r.u(padY), "paper");
  return { x, y: top, w, h: size.h };
}

function tabSize(ctx: Ctx, words: string, padY: number, padX: number): { w: number; h: number } {
  const { r } = ctx;
  const style = r.text("tab");
  return { w: measure(words, style) + 2 * r.u(padX), h: style.lineHeight + 2 * r.u(padY) };
}

function drawNowBody(ctx: Ctx, model: Extract<FrameModel, { page: "now" }>, body: Rect): void {
  const { canvas, r } = ctx;
  const { box, inner, border } = cardGeometry(r, body);
  drawTab(ctx, model.now.kind === "clear" ? "Now" : model.now.tab, body.x, body.y, 8, 20, box.w);
  canvas.strokeRect(box.x, box.y, box.w, box.h, border, "ink");
  const { now, next } = model;
  if (now.kind === "leaving") drawLeavingBody(ctx, now, next, inner);
  else {
    const area = contentArea(r, inner, next);
    if (now.kind === "clear") drawClearContent(ctx, now.allDone, area);
    else if (now.kind === "steps") drawStepContent(ctx, now, area);
    else drawTaskContent(ctx, now, area);
    if (next !== null) drawNextBlock(ctx, next, inner);
  }
  const { right } = columnsOf(r, body);
  drawNotes(ctx, placeNowNotes(r, model.notes, model.numbers.length, right), right);
  drawNowNumbers(ctx, model.numbers, right);
  drawComingUp(ctx, model.comingUp, right);
}

function columnsOf(r: Ruler, body: Rect): { left: Rect; right: Rect } {
  const left = { ...body, w: r.u(600) };
  const x = left.x + left.w + r.u(32);
  return { left, right: { ...body, x, w: body.x + body.w - x } };
}

function drawColumnHeading(ctx: Ctx, words: string, column: Rect): number {
  const { canvas, r } = ctx;
  const heading = r.text("heading");
  const top = column.y + r.u(8);
  drawLine(canvas, words, heading, column.x, top, "ink");
  return notesTop(r, column);
}

function comingUpBlocks(
  r: Ruler,
  visits: ComingUpVisit[],
  width: number,
  wholeTitles: number,
  scale = 1,
): ColumnBlock[] {
  const block = (text: string, name: StyleName, gap: number, maxLines: number): ColumnBlock => {
    const style = scaled(r.text(name), scale);
    return { ...breakLines(text, style, width, maxLines), style, gap: r.u(gap) * scale };
  };
  return visits.flatMap(({ day, time, label, place }, i) => {
    const next = visits[i + 1];
    const blocks = [block(`${time} ${label}`, "visit", 6, i < wholeTitles ? 2 : 1)];
    if (visits[i - 1]?.day !== day) blocks.unshift(block(day, "visitDay", i === 0 ? 0 : 22, 1));
    const samePlaceNext = next?.day === day && next.place === place;
    if (place !== null && !samePlaceNext) blocks.push(block(place, "visitPlace", 2, 2));
    return blocks;
  });
}

function fitComingUp(r: Ruler, visits: ComingUpVisit[], area: Rect): ColumnBlock[] {
  for (let count = visits.length; count > 0; count -= 1) {
    for (let wholeTitles = count; wholeTitles >= 0; wholeTitles -= 1) {
      const blocks = comingUpBlocks(r, visits.slice(0, count), area.w, wholeTitles);
      if (blocksHeight(blocks) <= area.h) return blocks;
    }
  }
  return [];
}

function drawComingUp(ctx: Ctx, visits: ComingUpVisit[], column: Rect): void {
  if (visits.length === 0) return;
  const y = drawColumnHeading(ctx, "Coming up", column);
  const area = { ...column, y, h: column.y + column.h - y };
  drawBlocks(ctx, fitComingUp(ctx.r, visits, area), area);
}

function drawAheadBody(ctx: Ctx, visits: ComingUpVisit[], body: Rect): void {
  const y = drawColumnHeading(ctx, "Coming up", body);
  const area = { ...body, y, h: body.y + body.h - y };
  const large = comingUpBlocks(ctx.r, visits, area.w, visits.length, AHEAD_SCALE);
  const fits = blocksHeight(large) <= area.h && !large.some((block) => block.truncated);
  drawBlocks(ctx, fits ? large : fitComingUp(ctx.r, visits, area), area);
}

function drawNumbers(
  ctx: Ctx,
  heading: string,
  numbers: FrameNumber[],
  column: Rect,
  top: number,
): void {
  if (numbers.length === 0) return;
  const { canvas, r } = ctx;
  const nameStyle = r.text("numberName");
  const phoneStyle = r.text("phoneNumber");
  drawLine(canvas, heading, r.text("numbersHeading"), column.x, top + r.u(19), "ink");
  for (const { slot, name, phone } of numbers) {
    const y = top + r.u(slot === 1 ? 65 : 167);
    drawLine(canvas, clipAtWord(name, nameStyle, column.w), nameStyle, column.x, y, "ink");
    const size = phoneStyle.size * Math.min(1, column.w / measure(phone, phoneStyle));
    const style = { ...phoneStyle, size };
    drawLine(canvas, phone, style, column.x, y + nameStyle.lineHeight, "ink");
  }
}

function nowNumbersTop(r: Ruler, column: Rect): number {
  return column.y + r.u(250);
}

function nowNotesArea(r: Ruler, column: Rect, numbers: number): Rect {
  return numbers === 0 ? column : { ...column, h: nowNumbersTop(r, column) - r.u(14) - column.y };
}

function drawNowNumbers(ctx: Ctx, numbers: FrameNumber[], column: Rect): void {
  drawNumbers(ctx, "Phone numbers", numbers, column, nowNumbersTop(ctx.r, column));
}

interface PlacedNote {
  index: number;
  text: string;
  whole: boolean;
  lines: string[];
  top: number;
}

function notesTop(r: Ruler, column: Rect): number {
  return column.y + r.u(8) + r.text("heading").lineHeight + r.u(14);
}

function placeNotes(
  r: Ruler,
  notes: FrameNote[],
  column: Rect,
  whenCrowded: "title" | "skip",
): PlacedNote[] {
  const style = r.text("note");
  const bottom = column.y + column.h;
  const linesOf = (text: string): string[] => breakLines(text, style, column.w, Infinity).lines;
  const heightOf = (lines: string[]): number => lines.length * style.lineHeight;
  const placed: PlacedNote[] = [];
  let top = notesTop(r, column);
  const room = bottom - top;
  notes.forEach(({ line, full }, index) => {
    const fits = (text: string): boolean => top + heightOf(linesOf(text)) <= bottom;
    const titleAllowed = whenCrowded === "title" || heightOf(linesOf(full)) > room;
    const text = [full, ...(titleAllowed ? [line] : [])].find(fits);
    if (text === undefined) return;
    const lines = linesOf(text);
    placed.push({ index, text, whole: text === full, lines, top });
    top += heightOf(lines) + r.u(16);
  });
  return placed;
}

function placeNowNotes(r: Ruler, notes: FrameNote[], numbers: number, column: Rect): PlacedNote[] {
  const area = nowNotesArea(r, column, numbers);
  return placeNotes(r, notes.slice(0, NOW_NOTES), area, "title");
}

function drawNotes(ctx: Ctx, placed: PlacedNote[], column: Rect): void {
  if (placed.length === 0) return;
  drawColumnHeading(ctx, "Good to know", column);
  for (const { lines, top } of placed) {
    drawLines(ctx, lines, ctx.r.text("note"), column.x, top, "ink");
  }
}

export function notesOnNowPage({ notes, numbers }: Wall, screen: Screen): PlacedNote[] {
  const r = new Ruler(screen);
  const { right } = columnsOf(r, pageGeometry(r, screen).body);
  return placeNowNotes(r, notes, numbers.length, right);
}

export function notesOnKnowPage(notes: FrameNote[], screen: Screen): number[] {
  const r = new Ruler(screen);
  const { left } = columnsOf(r, pageGeometry(r, screen).body);
  return placeNotes(r, notes, left, "skip").map(({ index }) => index);
}

function drawKnowBody(ctx: Ctx, model: Extract<FrameModel, { page: "know" }>, body: Rect): void {
  const { left, right } = columnsOf(ctx.r, body);
  drawNotes(ctx, placeNotes(ctx.r, model.notes, left, "skip"), left);
  const top = right.y - ctx.r.u(11);
  drawNumbers(ctx, "More phone numbers", model.moreNumbers, right, top);
  drawNowNumbers(ctx, model.numbers, right);
}

function cardGeometry(r: Ruler, body: Rect): { box: Rect; inner: Rect; border: number } {
  const tabHeight = r.text("tab").lineHeight + 2 * r.u(8);
  const box = { x: body.x, y: body.y + tabHeight, w: r.u(600), h: body.h - tabHeight };
  const border = r.line(6);
  const inner = {
    x: box.x + border + r.u(36),
    y: box.y + border + r.u(36),
    w: box.w - 2 * border - 2 * r.u(36),
    h: box.h - 2 * border - r.u(36) - r.u(32),
  };
  return { box, inner, border };
}

function pageGeometry(r: Ruler, screen: Screen): { body: Rect; stripTop: number; padX: number } {
  const padX = r.u(48);
  const stripTop = screen.height - r.u(100);
  let headerBottom = r.u(28);
  headerBottom += r.text("header").lineHeight + r.u(6);
  headerBottom += r.text("date").lineHeight + r.u(24);
  const bodyTop = headerBottom + r.line(6) + r.u(28);
  const body = {
    x: padX,
    y: bodyTop,
    w: screen.width - 2 * padX,
    h: stripTop - r.u(28) - bodyTop,
  };
  return { body, stripTop, padX };
}

export function nowCardGeometry(screen: Screen): {
  box: Rect;
  inner: Rect;
  nextTop: number;
  right: Rect;
} {
  const r = new Ruler(screen);
  const { body } = pageGeometry(r, screen);
  const { box, inner } = cardGeometry(r, body);
  return { box, inner, nextTop: nextBlockTop(r, inner), right: columnsOf(r, body).right };
}

function drawTodayBody(ctx: Ctx, model: Extract<FrameModel, { page: "today" }>, body: Rect): void {
  const { canvas, r } = ctx;
  const rowHeight = r.u(70);
  const pad = r.u(20);
  const timeStyle = r.text("rowTime");
  const timeWidth = r.u(150);
  const labelX = body.x + pad + timeWidth + r.u(24);
  const lineTop = (row: number, style: TextStyle): number =>
    body.y + row * rowHeight + (rowHeight - style.lineHeight) / 2;
  model.rows.forEach((row, i) => {
    const y = body.y + i * rowHeight;
    const tagText = row.mark === "now" ? "Now" : row.mark === "later" ? "Later" : null;
    const grey = row.mark === "done" || row.mark === "missed" || row.mark === "past";
    const paint: Paint = grey ? "grey" : "ink";
    const labelStyle = r.text(tagText !== null ? "rowLabelNow" : "rowLabel");
    let right = body.x + body.w - pad;
    if (tagText !== null) {
      canvas.strokeRect(body.x, y, body.w, rowHeight, r.line(5), "ink");
      const tag = tabSize(ctx, tagText, 4, 16);
      drawTab(ctx, tagText, right - tag.w, y + (rowHeight - tag.h) / 2, 4, 16, tag.w);
      right -= tag.w + r.u(24);
    } else if (row.mark === "done") {
      const check = r.u(30);
      drawIcon(canvas, "checkmark", right - check, y + (rowHeight - check) / 2, check, "grey");
      right -= check + r.u(24);
    }
    drawLine(
      canvas,
      oneLineIn(row.time, timeStyle, timeWidth),
      timeStyle,
      body.x + pad,
      lineTop(i, timeStyle),
      paint,
    );
    const label = oneLineIn(row.label, labelStyle, right - labelX);
    drawLine(canvas, label, labelStyle, labelX, lineTop(i, labelStyle), paint);
  });
  const style = r.text("rowLabel");
  const last = model.rows.length;
  if (model.hidden > 0) {
    drawLine(
      canvas,
      `And ${model.hidden} more later`,
      style,
      body.x + pad,
      lineTop(last, style),
      "grey",
    );
  } else if (last === 0) {
    drawLine(canvas, "Nothing planned today.", style, body.x + pad, lineTop(0, style), "ink");
  }
}

export function drawFrame(model: FrameModel, screen: Screen): Frame {
  const canvas = new Canvas(screen);
  const r = new Ruler(screen);
  const ctx = { canvas, r };
  const { body, stripTop, padX } = pageGeometry(r, screen);
  drawHeader(ctx, model, { x: padX, y: r.u(28), w: body.w, h: 0 });
  if (model.page === "now") drawNowBody(ctx, model, body);
  else if (model.page === "today") drawTodayBody(ctx, model, body);
  else if (model.page === "know") drawKnowBody(ctx, model, body);
  else drawAheadBody(ctx, model.comingUp, body);
  drawStrip(ctx, stripTop, padX);
  return canvas.toFrame();
}

export function renderFrame(state: DeviceState, screen: Screen, page: CarouselPage): Frame {
  return drawFrame(buildFrameModel(state, page), screen);
}

function drawsNextUp(state: DeviceState, screen: Screen): boolean {
  if (state.nextUpAfterDue === null) return false;
  const now = nowView(state);
  if (now.kind !== "leaving") return true;
  const { inner } = nowCardGeometry(screen);
  return fitBesideNext(new Ruler(screen), now, nextView(state.nextUpAfterDue), inner) !== null;
}

export function isDrawableScreen(screen: Screen): boolean {
  const { width, height, greys } = screen;
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    Number.isInteger(greys) &&
    width >= DRAWABLE_SCREEN.minWidth &&
    width <= DRAWABLE_SCREEN.maxWidth &&
    height >= DRAWABLE_SCREEN.minHeight &&
    height <= DRAWABLE_SCREEN.maxHeight &&
    greys >= 2 &&
    greys <= 256
  );
}

export function drawnNowPage(state: DeviceState, screen: Screen): NowPage {
  const page = {
    ...nowPageOf(state),
    notes: notesOnNowPage(state.wall, screen).map(({ text }) => text),
  };
  return drawsNextUp(state, screen) ? page : { ...page, next: null };
}

export function screenToDraw(screen: Screen | null | undefined): Screen {
  return screen != null && isDrawableScreen(screen) ? screen : DEFAULT_SCREEN;
}
