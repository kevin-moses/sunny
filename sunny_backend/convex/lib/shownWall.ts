import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { loadWallState } from "./deviceState";
import type { DeviceState } from "./deviceState";
import { displayReport } from "./displayFetches";
import type { DisplayReport, PageVersions, Shown } from "./displayFetches";
import {
  buildFrameModel,
  modelVersion,
  notesOnKnowPage,
  notesOnNowPage,
  screenToDraw,
} from "./frame";
import type { Screen } from "./frame";
import type { CarouselPage } from "./validators";
import { MORE_NUMBERS, isBareWall } from "./wall";
import type { Wall } from "./wall";
import { pairedDisplay } from "./wallData";

const PAGES_WHEN_UNREPORTED: readonly CarouselPage[] = ["now", "today"];

export type WallPlace =
  "now_page" | "good_to_know_page" | "page_not_drawn" | "no_room" | "cannot_draw";

export interface ShownWall {
  state: DeviceState;
  screen: Screen;
  display: DisplayReport;
  shown: Shown;
  places: Map<string, WallPlace>;
}

function placeOn(onNow: boolean, onKnow: boolean, pages: readonly CarouselPage[]): WallPlace {
  if (onNow && pages.includes("now")) return "now_page";
  if (onKnow && pages.includes("know")) return "good_to_know_page";
  return onNow || onKnow ? "page_not_drawn" : "no_room";
}

export function wallPlaces(
  wall: Wall,
  undrawable: string[],
  pages: readonly CarouselPage[],
  screen: Screen,
): Map<string, WallPlace> {
  const { notes, numbers, moreNumbers } = wall;
  const wholeOnNow = new Set(
    notesOnNowPage(wall, screen)
      .filter(({ whole }) => whole)
      .map(({ index }) => index),
  );
  const onKnow = new Set(notesOnKnowPage(notes, screen));
  return new Map<string, WallPlace>([
    ...undrawable.map((id) => [id, "cannot_draw"] as const),
    ...notes.map(({ id }, i) => [id, placeOn(wholeOnNow.has(i), onKnow.has(i), pages)] as const),
    ...numbers.map(({ id }) => [id, placeOn(true, true, pages)] as const),
    ...moreNumbers.map(({ id }, i) => [id, placeOn(false, i < MORE_NUMBERS, pages)] as const),
  ]);
}

function latestVersions(state: DeviceState, pages: readonly CarouselPage[]): Partial<PageVersions> {
  const versionOf = (page: CarouselPage): string => modelVersion(buildFrameModel(state, page));
  return {
    ...(pages.includes("now") ? { now: versionOf("now") } : {}),
    ...(pages.includes("know") && !isBareWall(state.wall) ? { know: versionOf("know") } : {}),
  };
}

export async function loadShownWall(
  ctx: QueryCtx,
  householdId: Id<"households">,
  now: number,
): Promise<ShownWall> {
  const [paired, { state, undrawable }] = await Promise.all([
    pairedDisplay(ctx, householdId),
    loadWallState(ctx, householdId, now),
  ]);
  const pages = paired?.device.pages ?? PAGES_WHEN_UNREPORTED;
  const screen = screenToDraw(paired?.device.screen);
  return {
    state,
    screen,
    display:
      paired === null
        ? { kind: "none" }
        : displayReport(
            paired.device.lastSeenAt,
            paired.fetched?.shown ?? null,
            latestVersions(state, pages),
            now,
          ),
    shown: paired?.fetched?.shown ?? {},
    places: wallPlaces(state.wall, undrawable, pages, screen),
  };
}
