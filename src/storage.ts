// Idempotency: track processed items in Redis/KV to avoid duplicate actions.
// Uses atomic SETNX to prevent race conditions between concurrent triggers.

import type { TriggerContext } from "@devvit/public-api";
import type { Mode } from "./settings.js";

const TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const HIDDEN = "hidden";

// Both triggers and Reddit models use full IDs (t3_ posts, t1_ comments).
export function itemType(id: string): "post" | "comment" {
  return id.startsWith("t3_") ? "post" : "comment";
}

function storageKey(id: string): string {
  return `processed:${itemType(id)}:${id}`;
}

/**
 * Atomically claim an item for processing.
 * Returns true if this call claimed it (proceed with action).
 * Returns false if already processed (skip).
 *
 * Uses Redis SETNX (nx: true) so that check + mark is a single atomic
 * operation — no race window between isAlreadyProcessed and markProcessed.
 */
export async function claimForProcessing(
  context: TriggerContext,
  id: string,
  mode: Mode
): Promise<boolean> {
  const key = storageKey(id);
  const result = await context.redis.set(key, mode, {
    nx: true,
    expiration: new Date(Date.now() + TTL_MS),
  });
  // redis.set with nx may return "OK", true, or falsy depending on Devvit version
  return !!result;
}

// Only this mode can generate a removal before the app posts its own reply.
export async function wasRemovalMode(context: TriggerContext, postId: string) {
  return (await context.redis.get(storageKey(postId))) === "remove_posts";
}

// A removal can arrive before the create event or while submitComment is pending.
// Overwrite the claim so a late create is blocked and an in-flight one can tell.
export async function markHidden(context: TriggerContext, id: string) {
  await context.redis.set(storageKey(id), HIDDEN, {
    expiration: new Date(Date.now() + TTL_MS),
  });
}

export async function isHidden(context: TriggerContext, id: string) {
  return (await context.redis.get(storageKey(id))) === HIDDEN;
}
