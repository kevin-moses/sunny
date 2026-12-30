import { APIConnectionError, APIError } from "@typesafe-ai/sdk";
import { GoogleApiError } from "./google";
import { googleFailure } from "./googleGrant";
import type { GoogleCause } from "./googleGrant";
import { jevFailure } from "./jevFailure";
import type { JevCause } from "./jevFailure";
import type { HoldService } from "./serviceHolds";

export type MailCause = GoogleCause | JevCause;

export function mailFailure(e: unknown): MailCause {
  return jevFailure(e) ?? googleFailure(e) ?? "retry";
}

function saysUnavailable(status: number): boolean {
  return status === 429 || status >= 500;
}

export function unavailableService(e: unknown): HoldService | null {
  if (e instanceof APIConnectionError) return "jev";
  if (e instanceof APIError) return saysUnavailable(e.status) ? "jev" : null;
  if (e instanceof GoogleApiError) return saysUnavailable(e.status) ? "gmail" : null;
  return null;
}
