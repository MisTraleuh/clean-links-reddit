import type { Comment, Post, TriggerContext } from "@devvit/public-api";
import { isAppAccount } from "./guards.js";
import { isHidden, itemType, markHidden, wasRemovalMode } from "./storage.js";

// Never interpolate the parent's content, the footer or a private moderation reason.
function retractionText(parentId: string): string {
  return `[RETRACTED] The original ${itemType(
    parentId
  )} is gone, so I cleaned up my own reply.`;
}

function unverifiedText(parentId: string): string {
  return `[RETRACTED] I couldn't check if the original ${itemType(
    parentId
  )} was still visible, so I took my reply back. Doing my best here, I'm just a broom 🧹`;
}

function replyKey(parentId: string): string {
  return `reply:${itemType(parentId)}:${parentId}`;
}

/** Check the live model, since create events can arrive after a removal or edit. */
export async function canReply(context: TriggerContext, parent: Post | Comment) {
  if (
    parent.removed ||
    parent.spam ||
    (parent.bannedAtUtc && !parent.approved) ||
    parent.authorName === "[deleted]" ||
    ("removedByCategory" in parent && parent.removedByCategory) ||
    ("removedBy" in parent && parent.removedBy) ||
    parent.body === "[deleted]" ||
    parent.body === "[removed]"
  ) {
    return false;
  }

  // The seven-day processing claim can expire while a reply is still public.
  if (await context.redis.get(replyKey(parent.id))) return false;
  return !(await isHidden(context, parent.id));
}

/** Keep only the two IDs until retraction, independently of the processing TTL. */
export async function trackReply(context: TriggerContext, reply: Comment) {
  const parentId = reply.parentId;
  try {
    await context.redis.set(replyKey(parentId), reply.id);
    if (!(await isHidden(context, parentId))) return;
  } catch (error) {
    // Don't leave a public copy that we cannot find again.
    await reply.edit({ text: unverifiedText(parentId) });
    throw error;
  }
  // Use the returned model immediately, before the new reply is readable by ID.
  await retractReply(context, parentId, reply);
}

/** Ignore only the app's own deliberate removal before a remove_posts reply. */
export async function onModeratorRemoval(
  context: TriggerContext,
  postId: string | undefined,
  moderator?: string
) {
  if (!postId) return;
  // PostDelete omits the moderator. Avoid looking up deleted posts for other modes.
  if (!moderator && (await wasRemovalMode(context, postId))) {
    const post = await context.reddit.getPostById(postId).catch(() => undefined);
    moderator = post?.removedBy;
  }
  if (!isAppAccount(moderator, context.appSlug)) {
    await onParentHidden(context, postId);
  }
}

export async function onParentHidden(
  context: TriggerContext,
  parentId: string | undefined
): Promise<void> {
  if (!parentId) return;
  // Write before reading, just as trackReply writes the ID before checking
  // this marker. Whichever handler runs second will see the other's write.
  await markHidden(context, parentId);
  const replyId = await context.redis.get(replyKey(parentId));
  if (replyId) await retractReply(context, parentId, replyId);
}

async function retractReply(
  context: TriggerContext,
  parentId: string,
  target: string | Comment
) {
  // Deletion, ModAction and AutoModerator can all report the same removal.
  const replyId = typeof target === "string" ? target : target.id;
  const lock = `retracting:${replyId}`;
  const acquired = await context.redis.set(lock, "1", {
    nx: true,
    expiration: new Date(Date.now() + 30_000),
  });
  if (!acquired) return;

  try {
    // Retry one failed Reddit call. Re-read first in case the edit succeeded
    // but its response was lost. Keep the mapping if both attempts fail.
    const retracted = await editOwnReply(context, parentId, target).catch(() =>
      editOwnReply(context, parentId, replyId)
    );
    if (retracted) await context.redis.del(replyKey(parentId));
  } finally {
    await context.redis.del(lock);
  }
}

async function editOwnReply(
  context: TriggerContext,
  parentId: string,
  target: string | Comment
): Promise<boolean> {
  const reply =
    typeof target === "string" ? await context.reddit.getCommentById(target) : target;
  if (reply.parentId !== parentId || !isAppAccount(reply.authorName, context.appSlug)) {
    return false;
  }
  const text = retractionText(parentId);
  if (reply.body !== text) await reply.edit({ text });
  return true;
}
