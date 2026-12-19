import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TriggerContext, TriggerEvent } from "@devvit/public-api";
import "../src/main.js";
import { EventSource, triggers } from "./devvit-stub.js";

const parentId = "t1_parent";
const postId = "t3_parent";
const original = "[Private label](https://example.com/a?utm_source=tracking)";
const retracted = "[RETRACTED] The original comment is gone, so I cleaned up my own reply.";
const postRetraction =
  "[RETRACTED] The original post is gone, so I cleaned up my own reply.";

function setup() {
  const values = new Map<string, string>();
  const redis = {
    async get(key: string) {
      return values.get(key);
    },
    async set(key: string, value: string, options?: { nx?: boolean; expiration?: Date }) {
      if (options?.nx && values.has(key)) return "";
      values.set(key, value);
      return "OK";
    },
    async del(key: string) {
      values.delete(key);
    },
  };
  const parent = { id: parentId, authorName: "alice", body: original };
  const post = {
    id: postId,
    authorName: "alice",
    body: original as string | undefined,
    url: "https://www.reddit.com/r/test/comments/parent/",
    remove: vi.fn(),
  };
  const reply = {
    id: "t1_reply",
    parentId,
    authorName: "Clean-Links",
    body: "",
    distinguish: vi.fn(),
    edit: vi.fn(async ({ text }: { text: string }) => {
      reply.body = text;
    }),
  };
  const reddit = {
    getPostById: vi.fn(async (id: string) => {
      if (id !== postId) throw new Error("Unexpected post ID");
      return post;
    }),
    getCommentById: vi.fn(async (id: string) => {
      if (id === parent.id) return parent;
      if (id === reply.id) return reply;
      throw new Error("Unexpected ID");
    }),
    submitComment: vi.fn(async ({ id, text }: { id: string; text: string }) => {
      reply.parentId = id;
      reply.body = text;
      return reply;
    }),
    report: vi.fn(),
  };
  const settings: Record<string, unknown> = {
    custom_footer_message: "Footer {author} {dirty_link} {cleaned_link}",
  };
  const context = {
    appSlug: "clean-links",
    settings: { get: async (key: string) => settings[key] },
    redis,
    reddit,
  } as unknown as TriggerContext;
  const fire = async (event: TriggerEvent, payload: object) =>
    triggers.get(event)!(payload, context);
  const create = (flags = {}) =>
    fire("CommentCreate", {
      comment: { id: parentId, body: original, ...flags },
      author: { name: "alice" },
    });
  const remove = () =>
    fire("CommentDelete", {
      commentId: parentId,
      parentId: "t1_ancestor",
    });
  const filter = () =>
    fire("AutomoderatorFilterComment", {
      comment: { id: parentId },
      reason: "Private AutoModerator rule",
    });
  const mod = (action: string) =>
    fire("ModAction", { action, targetComment: { id: parentId } });
  const createPost = (fields = {}) =>
    fire("PostCreate", {
      post: { id: postId, selftext: original, ...fields },
      author: { name: "alice" },
    });
  return {
    fire,
    post,
    createPost,
    create,
    remove,
    filter,
    mod,
    reddit,
    redis,
    settings,
    parent,
    reply,
    values,
  };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("Clean Links comment replies", () => {
  it.each(["deletion", "AutoModerator", "removecomment", "spamcomment"])(
    "replaces the full reply on %s even if scanning has since been disabled",
    async (action) => {
      const { create, remove, filter, mod, reply, reddit, settings, values } = setup();
      await create();
      expect(reply.body).toContain("Private label");
      expect(reply.body).toContain(
        "Footer u/alice https://example.com/a?utm_source=tracking"
      );
      expect(reply.distinguish).toHaveBeenCalledOnce();
      expect([...values.values()]).toContain(reply.id);
      expect([...values.values()].join(" ")).not.toMatch(/https|alice|Private/);
      settings.scan_comments = false;
      reddit.getCommentById.mockClear();
      if (action === "deletion") await remove();
      else if (action === "AutoModerator") await filter();
      else await mod(action);
      expect(reddit.getCommentById.mock.calls).toEqual([[reply.id]]);
      expect(reply.edit).toHaveBeenCalledWith({ text: retracted });
      expect(reply.body).toBe(retracted);
      expect([...values.values()]).not.toContain(reply.id);
      expect(reddit.submitComment).toHaveBeenCalledOnce();
    }
  );

  it.each([
    { removed: true },
    { spam: true },
    { bannedAtUtc: 123 },
    { body: "[removed]" },
    { body: "[deleted]" },
    { authorName: "[deleted]" },
    { body: "Author edited out the URL." },
  ])("skips a stale create event when the live comment has %o", async (changes) => {
    const { parent, create, reddit } = setup();
    Object.assign(parent, changes);
    await create();
    expect(reddit.submitComment).not.toHaveBeenCalled();
  });

  it("uses the current link and label if the original comment changed", async () => {
    const { parent, create, reply } = setup();
    parent.body = "[Current](https://example.org/b?fbclid=z)";
    await create();
    expect(reply.body).toContain("Current");
    expect(reply.body).toContain("https://example.org/b");
    expect(reply.body).not.toMatch(/Private|example\.com/);
  });

  it("skips already deleted or spam snapshots and out-of-order removals", async () => {
    const { create, filter, reddit } = setup();
    await create({ deleted: true });
    await create({ spam: true });
    await filter();
    await create();
    expect(reddit.getCommentById).not.toHaveBeenCalled();
    expect(reddit.submitComment).not.toHaveBeenCalled();
  });

  it("retracts a reply if filtering happens during submission", async () => {
    const { create, filter, reddit, reply } = setup();
    reddit.submitComment.mockImplementationOnce(async ({ text }) => {
      reply.body = text;
      await filter();
      return reply;
    });
    await create();
    expect(reply.body).toBe(retracted);
    expect(reply.edit).toHaveBeenCalledOnce();
  });

  it("handles overlapping and repeated removal events only once", async () => {
    const { create, remove, filter, mod, reply, reddit } = setup();
    await create();
    await Promise.all([remove(), filter(), mod("spamcomment")]);
    await remove();
    await create();
    expect(reply.edit).toHaveBeenCalledOnce();
    expect(reddit.submitComment).toHaveBeenCalledOnce();
  });

  it("can still withdraw the original reply after the processing claim expires", async () => {
    const { create, remove, reply, redis, reddit } = setup();
    const writes = vi.spyOn(redis, "set");
    await create();
    const mapping = writes.mock.calls.find(([, value]) => value === reply.id);
    expect(mapping).toBeDefined();
    expect(mapping?.[2]?.expiration).toBeUndefined();
    await redis.del(`processed:comment:${parentId}`);
    await create();
    expect(reddit.submitComment).toHaveBeenCalledOnce();
    await remove();
    expect(reply.body).toBe(retracted);
  });

  it.each([{ authorName: "someone-else" }, { parentId: "t1_elsewhere" }])(
    "refuses to edit an unrelated comment with %o",
    async (changes) => {
      const { create, remove, reply } = setup();
      await create();
      Object.assign(reply, changes);
      await remove();
      expect(reply.edit).not.toHaveBeenCalled();
    }
  );

  it("ignores unrelated mod actions and missing targets", async () => {
    const { create, mod, fire, reply } = setup();
    await create();
    await mod("approvecomment");
    await mod("lock");
    await fire("ModAction", { action: "removecomment" });
    await fire("AutomoderatorFilterComment", {});
    await fire("CommentDelete", { parentId, commentId: reply.id });
    expect(reply.edit).not.toHaveBeenCalled();
  });

  it("checks whether an edit took effect before retrying a failed request", async () => {
    const { create, remove, reply, values } = setup();
    await create();
    reply.edit.mockImplementationOnce(async ({ text }) => {
      reply.body = text;
      throw new Error("Lost response");
    });
    await remove();
    expect(reply.edit).toHaveBeenCalledOnce();
    expect([...values.values()]).not.toContain(reply.id);
  });

  it("keeps the ID and releases the lock if both edit attempts fail", async () => {
    const { create, remove, reply } = setup();
    await create();
    reply.edit
      .mockRejectedValueOnce(new Error("Reddit unavailable"))
      .mockRejectedValueOnce(new Error("Reddit unavailable"));
    await expect(remove()).rejects.toThrow("Reddit unavailable");
    expect(reply.edit).toHaveBeenCalledTimes(2);
    await remove();
    expect(reply.body).toBe(retracted);
  });

  it("does not publish if the live comment cannot be fetched", async () => {
    const { create, reddit } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    reddit.getCommentById.mockRejectedValueOnce(new Error("not found"));
    await create();
    expect(reddit.submitComment).not.toHaveBeenCalled();
  });

  it("withdraws an untrackable reply immediately", async () => {
    const { create, redis, reply } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const set = redis.set;
    vi.spyOn(redis, "set").mockImplementation(async (key, value, options) => {
      if (value === reply.id) throw new Error("Redis unavailable");
      return set(key, value, options);
    });
    await create();
    expect(reply.body).toBe(
      "[RETRACTED] I couldn't check if the original comment was still visible, so I took my reply back. Doing my best here, I'm just a broom 🧹"
    );
  });

  it("does not edit a post reply when a comment with the same base ID is removed", async () => {
    const { createPost, settings, create, remove, reply, reddit, values } = setup();
    await createPost();
    expect([...values.values()]).toContain(reply.id);
    settings.mode = ["report_to_mods"];
    await create();
    expect(reddit.report).toHaveBeenCalledOnce();
    await remove();
    expect(reddit.submitComment).toHaveBeenCalledOnce();
    expect(reply.edit).not.toHaveBeenCalled();
  });
});

describe("Clean Links post replies", () => {
  it.each([
    EventSource.USER,
    EventSource.MODERATOR,
    EventSource.ADMIN,
    EventSource.UNKNOWN_EVENT_SOURCE,
  ])("withdraws only its direct reply on PostDelete with source %s", async (source) => {
    const { createPost, post, fire, reply, reddit, settings, values } = setup();
    await createPost();
    expect(reply.parentId).toBe(postId);
    expect(reply.body).toContain("Private label");
    expect(reply.body).toContain(
      "Footer u/alice https://example.com/a?utm_source=tracking"
    );
    expect([...values.values()]).toContain(reply.id);
    settings.mode = ["dry_run"];
    reddit.getPostById.mockRejectedValue(new Error("Post no longer accessible"));
    await fire("PostDelete", { postId, source });
    expect(reply.edit).toHaveBeenCalledWith({ text: postRetraction });
    expect(reply.body).toBe(postRetraction);
    expect([...values.values()]).not.toContain(reply.id);
    expect(post.remove).not.toHaveBeenCalled();
    expect(reddit.submitComment).toHaveBeenCalledOnce();
  });

  it.each(["removelink", "spamlink", "filter"])(
    "retracts a link-only post on %s without needing PostDelete",
    async (action) => {
      const { createPost, fire, post, reply } = setup();
      post.body = undefined;
      post.url = "https://example.org/article?utm_medium=share";
      await createPost({ selftext: "", url: post.url });
      expect(reply.body).toContain("https://example.org/article");
      if (action === "filter") {
        await fire("AutomoderatorFilterPost", { post, reason: "Private mod reason" });
      } else {
        await fire("ModAction", { action, targetPost: post, moderator: { name: "alice" } });
      }
      expect(reply.body).toBe(postRetraction);
      await fire("PostDelete", { postId });
      expect(reply.edit).toHaveBeenCalledOnce();
    }
  );

  it.each([
    { removed: true },
    { spam: true },
    { removedBy: "AutoModerator" },
    { removedByCategory: "automod_filtered" },
    { removedByCategory: "deleted" },
    { removedByCategory: "author" },
    { removedByCategory: "moderator" },
    { body: "[removed]" },
    { body: "[deleted]" },
    { authorName: "[deleted]" },
  ])("does not reshare a hidden post with %o", async (changes) => {
    const { createPost, post, reddit } = setup();
    Object.assign(post, { url: "https://example.org/?utm_medium=share" }, changes);
    await createPost();
    expect(reddit.submitComment).not.toHaveBeenCalled();
    expect(post.remove).not.toHaveBeenCalled();
  });

  it("does not publish links from a stale or filtered PostCreate event", async () => {
    const { createPost, fire, reddit } = setup();
    await createPost({ deleted: true });
    await createPost({ spam: true });
    await fire("AutomoderatorFilterPost", { post: { id: postId } });
    await createPost();
    expect(reddit.getPostById).not.toHaveBeenCalled();
    expect(reddit.submitComment).not.toHaveBeenCalled();
  });

  it("uses the current post body instead of a stale event", async () => {
    const { createPost, post, reply } = setup();
    post.body = "[New label](https://example.org/new?fbclid=1)";
    await createPost();
    expect(reply.body).toContain("New label");
    expect(reply.body).not.toMatch(/Private|example\.com/);
  });

  it("handles a deletion during publication and overlapping mod actions", async () => {
    const { createPost, post, fire, reply, reddit } = setup();
    reddit.submitComment.mockImplementationOnce(async ({ id, text }) => {
      reply.parentId = id;
      reply.body = text;
      await Promise.all([
        fire("PostDelete", { postId, source: EventSource.USER }),
        fire("ModAction", { action: "removelink", targetPost: post }),
      ]);
      return reply;
    });
    await createPost();
    expect(reply.body).toBe(postRetraction);
    expect(reply.edit).toHaveBeenCalledOnce();
  });

  it("does not retract on approvals, missing targets or unrelated comments", async () => {
    const { createPost, fire, post, reply } = setup();
    await createPost();
    await fire("ModAction", { action: "approvelink", targetPost: post });
    await fire("ModAction", { action: "removecomment", targetPost: post });
    await fire("AutomoderatorFilterPost", {});
    await fire("PostDelete", {});
    reply.parentId = "t3_elsewhere";
    await fire("PostDelete", { postId });
    expect(reply.edit).not.toHaveBeenCalled();
  });

  it("distinguishes the bot's own removal before the reply from a later author deletion", async () => {
    const { createPost, fire, post, settings, reply } = setup();
    settings.mode = ["remove_posts"];
    post.remove.mockImplementationOnce(async () => {
      Object.assign(post, { removed: true, removedBy: "clean-links" });
      await fire("ModAction", {
        action: "removelink",
        targetPost: post,
        moderator: { name: "clean-links" },
      });
    });
    await createPost();
    expect(post.remove).toHaveBeenCalledOnce();
    await fire("PostDelete", { postId, source: EventSource.MODERATOR });
    expect(reply.body).toContain("Private label");
    expect(reply.edit).not.toHaveBeenCalled();
    await fire("PostDelete", { postId, source: EventSource.USER });
    expect(reply.body).toBe(postRetraction);
  });

  it("still retracts for a human moderator after a remove_posts reply", async () => {
    const { createPost, fire, post, settings, reply } = setup();
    settings.mode = ["remove_posts"];
    await createPost();
    Object.assign(post, { removed: true, removedBy: "another-mod" });
    await fire("PostDelete", { postId, source: EventSource.MODERATOR });
    expect(reply.body).toBe(postRetraction);
  });

  it("does not mistake an unavailable post for a confirmed app removal", async () => {
    const { createPost, fire, reddit, settings, reply } = setup();
    settings.mode = ["remove_posts"];
    await createPost();
    reddit.getPostById.mockRejectedValueOnce(new Error("not found"));
    await fire("PostDelete", { postId, source: EventSource.MODERATOR });
    expect(reply.body).toBe(postRetraction);
  });

  it("withdraws an untrackable post reply with the post-specific notice", async () => {
    const { createPost, redis, reply } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const set = redis.set;
    vi.spyOn(redis, "set").mockImplementation(async (key, value, options) => {
      if (value === reply.id) throw new Error("Redis unavailable");
      return set(key, value, options);
    });
    await createPost();
    expect(reply.body).toBe(
      "[RETRACTED] I couldn't check if the original post was still visible, so I took my reply back. Doing my best here, I'm just a broom 🧹"
    );
  });
});
