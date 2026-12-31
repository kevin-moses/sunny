import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { action, internalMutation, internalQuery } from "./_generated/server";
import {
  deviceRoute,
  doneHeaders,
  findDeviceByTokenHash,
  gate,
  notModified,
  sendsBack,
  unauthorizedResponse,
} from "./deviceApi";
import { requireCaregiverReader } from "./lib/access";
import { loadDeviceState } from "./lib/deviceState";
import type { DeviceState } from "./lib/deviceState";
import { lastFetchOf, recordShown, shownAfter } from "./lib/displayFetches";
import {
  DEFAULT_SCREEN,
  DRAWABLE_SCREEN,
  buildFrameModel,
  drawFrame,
  drawnNowPage,
  frameEtag,
  isDrawableScreen,
  modelVersion,
  renderFrame,
  screenToDraw,
} from "./lib/frame";
import type { FrameFormat } from "./lib/frame";
import { encodePacked } from "./lib/framePacked";
import { encodePng } from "./lib/framePng";
import { NO_STORE, errorResponse } from "./lib/httpResponse";
import type { NowPage } from "./lib/nowPage";
import { CAROUSEL_PAGES, carouselPage, shownNumber } from "./lib/validators";
import type { CarouselPage, DeviceScreen } from "./lib/validators";
import { isBareWall, numbersOnPage } from "./lib/wall";
import { pairedDisplay } from "./lib/wallData";

export const PAGES_HEADER = "Sunny-Pages";

const FRAME_CONTENT_TYPES: Record<FrameFormat, string> = {
  png: "image/png",
  packed: "application/octet-stream",
};

export const frameSourceByToken = internalQuery({
  args: { tokenHash: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<{
    state: DeviceState;
    screen: DeviceScreen | null;
    lastFetch: Doc<"displayFetches"> | null;
  } | null> => {
    const device = await findDeviceByTokenHash(ctx, args.tokenHash);
    if (device === null) return null;
    const [state, lastFetch] = await Promise.all([
      loadDeviceState(ctx, device.householdId, Date.now()),
      lastFetchOf(ctx, device._id),
    ]);
    return { state, screen: device.screen ?? null, lastFetch };
  },
});

export const recordFrame = internalMutation({
  args: {
    tokenHash: v.string(),
    page: carouselPage,
    version: v.string(),
    sentBack: v.boolean(),
    numbers: v.array(shownNumber),
    bareWall: v.boolean(),
  },
  handler: async (ctx, { tokenHash, ...fetched }): Promise<null> => {
    const device = await findDeviceByTokenHash(ctx, tokenHash);
    if (device === null) return null;
    const last = await lastFetchOf(ctx, device._id);
    const shown = shownAfter(last?.shown ?? null, fetched);
    if (shown !== null) await recordShown(ctx, device._id, shown);
    return null;
  },
});

export const previewSource = internalQuery({
  args: { householdId: v.id("households") },
  handler: async (ctx, { householdId }): Promise<{ state: DeviceState; screen: DeviceScreen }> => {
    await requireCaregiverReader(ctx, householdId);
    const [state, display] = await Promise.all([
      loadDeviceState(ctx, householdId, Date.now()),
      pairedDisplay(ctx, householdId),
    ]);
    return { state, screen: screenToDraw(display?.device.screen) };
  },
});

interface NowPreview {
  png: ArrayBuffer;
  page: NowPage;
}

export const preview = action({
  args: { householdId: v.id("households") },
  handler: async (ctx, args): Promise<NowPreview> => {
    const { state, screen } = await ctx.runQuery(internal.deviceFrame.previewSource, args);
    return {
      png: encodePng(renderFrame(state, screen, "now")).slice().buffer,
      page: drawnNowPage(state, screen),
    };
  },
});

function parseFrameQuery(url: URL): { page: CarouselPage; format: FrameFormat } | string {
  const params = url.searchParams;
  const extra = [...params.keys()].find((k) => k !== "page" && k !== "format");
  if (extra !== undefined) return "Only the page and format parameters are allowed";
  const pages = params.getAll("page");
  const formats = params.getAll("format");
  const page = pages[0] as CarouselPage;
  const format = formats[0] as FrameFormat;
  if (pages.length !== 1 || !CAROUSEL_PAGES.includes(page)) {
    return `page must be one of ${CAROUSEL_PAGES.join(", ")}`;
  }
  if (formats.length !== 1 || !Object.hasOwn(FRAME_CONTENT_TYPES, format)) {
    return "format must be one of png, packed";
  }
  return { page, format };
}

export const getFrame = deviceRoute("Could not draw the frame", async (ctx, request) => {
  const tokenHash = await gate(ctx, request);
  if (tokenHash instanceof Response) return tokenHash;
  const query = parseFrameQuery(new URL(request.url));
  if (typeof query === "string") return errorResponse(400, "invalid", query);
  const source = await ctx.runQuery(internal.deviceFrame.frameSourceByToken, { tokenHash });
  if (source === null) return unauthorizedResponse();
  const screen = source.screen ?? DEFAULT_SCREEN;
  if (!isDrawableScreen(screen)) {
    return errorResponse(
      400,
      "invalid",
      `Frames are drawn for screens of ${DRAWABLE_SCREEN.minWidth} x ${DRAWABLE_SCREEN.minHeight} to ${DRAWABLE_SCREEN.maxWidth} x ${DRAWABLE_SCREEN.maxHeight} pixels`,
    );
  }
  const stateHeaders = {
    ...doneHeaders(source.state),
    [PAGES_HEADER]: source.state.tuning.carousel.pages.join(","),
  };
  const model = buildFrameModel(source.state, query.page);
  const etag = `"${frameEtag(model, screen, query.format)}"`;
  const fetched = {
    page: query.page,
    version: modelVersion(model),
    sentBack: sendsBack(request, etag),
    numbers: numbersOnPage(source.state.wall, query.page),
    bareWall: isBareWall(source.state.wall),
  };
  if (shownAfter(source.lastFetch?.shown ?? null, fetched) !== null) {
    await ctx.runMutation(internal.deviceFrame.recordFrame, { tokenHash, ...fetched });
  }
  const cached = notModified(request, etag, stateHeaders);
  if (cached !== null) return cached;
  const frame = drawFrame(model, screen);
  const body = query.format === "png" ? encodePng(frame) : encodePacked(frame);
  return new Response(body, {
    status: 200,
    headers: {
      ...NO_STORE,
      ...stateHeaders,
      "Content-Type": FRAME_CONTENT_TYPES[query.format],
      ETag: etag,
    },
  });
});
