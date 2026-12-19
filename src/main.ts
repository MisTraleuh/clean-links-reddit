import { Devvit, EventSource } from "@devvit/public-api";
import { registerSettings } from "./settings.js";
import { onPostCreate, onCommentCreate } from "./triggers.js";
import { onModeratorRemoval, onParentHidden } from "./retractions.js";

Devvit.configure({
  redditAPI: true,
  redis: true,
});

registerSettings();

Devvit.addTrigger({
  event: "PostCreate",
  onEvent: onPostCreate,
});

Devvit.addTrigger({
  event: "PostDelete",
  onEvent: (event, context) =>
    event.source === EventSource.MODERATOR
      ? onModeratorRemoval(context, event.postId)
      : onParentHidden(context, event.postId),
});

Devvit.addTrigger({
  event: "AutomoderatorFilterPost",
  onEvent: (event, context) => onParentHidden(context, event.post?.id),
});

Devvit.addTrigger({
  event: "CommentCreate",
  onEvent: onCommentCreate,
});

Devvit.addTrigger({
  event: "CommentDelete",
  onEvent: (event, context) => onParentHidden(context, event.commentId),
});

Devvit.addTrigger({
  event: "AutomoderatorFilterComment",
  onEvent: (event, context) => onParentHidden(context, event.comment?.id),
});

Devvit.addTrigger({
  event: "ModAction",
  onEvent: (event, context) => {
    if (event.action === "removecomment" || event.action === "spamcomment") {
      return onParentHidden(context, event.targetComment?.id);
    }
    if (event.action === "removelink") {
      return onModeratorRemoval(context, event.targetPost?.id, event.moderator?.name);
    }
    if (event.action === "spamlink") {
      return onParentHidden(context, event.targetPost?.id);
    }
  },
});

export default Devvit;
