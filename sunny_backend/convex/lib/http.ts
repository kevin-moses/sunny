export interface TimedResponse {
  ok: boolean;
  status: number;
  text: string;
  json: () => unknown;
}

export function plainHttpsUrl(text: string): URL | null {
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  const plain = url.port === "" && url.username === "" && url.password === "";
  return url.protocol === "https:" && plain ? url : null;
}

async function withTimeout<T>(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export async function timedFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<TimedResponse> {
  return await withTimeout(timeoutMs, async (signal) => {
    const res = await fetch(url, { ...init, signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, json: () => JSON.parse(text) as unknown };
  });
}

async function readUpTo(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<string | null> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function fetchSmallFile(
  url: string,
  accept: string,
  timeoutMs: number,
  maxBytes: number,
): Promise<string | null> {
  return await withTimeout(timeoutMs, async (signal) => {
    const init: RequestInit = { method: "GET", headers: { accept }, redirect: "manual", signal };
    const res = await fetch(url, init);
    if (res.status === 200 && res.body !== null) return await readUpTo(res.body, maxBytes);
    await res.body?.cancel();
    return null;
  });
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isJsonObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function isTimeoutError(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";
}
