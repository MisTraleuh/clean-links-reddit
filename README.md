# Clean Links

A Reddit Devvit moderation app that detects URLs containing tracking parameters and helps moderators deal with them — quietly, reliably, and without pretending it can do things it can't.

**Clean Links is free and open source** (BSD-3-Clause), hosted at
[github.com/MisTraleuh/clean-links-reddit](https://github.com/MisTraleuh/clean-links-reddit).
Issues, ideas and pull requests are welcome.

## What it does

- Detects tracking parameters in URLs across posts and comments
- Provides cleaned versions of dirty links
- Withdraws its own reply when the original post or comment is deleted, removed or filtered
- Supports 4 moderation modes from public reply to fully silent
- Tracks processed items in Redis to never act twice on the same content

### What it does NOT do

- **It does not edit user content.** Reddit Devvit apps cannot reliably modify other users' posts or comments. This app will never pretend to fix content in place.
- **It does not remove comments.** Removing comments collapses the entire thread and hides the bot's replacement. Only posts can be removed.

### Why these limitations?

These are Reddit Devvit platform constraints, not design choices. The app is built to be honest about what is and isn't possible, so moderators can trust its behavior.

## Example

Original link:
```
https://example.com/article?id=123&utm_source=reddit&utm_medium=social&fbclid=abc123
```

Bot reply:
```
Cleaned link:
https://example.com/article?id=123
```

## When a post or comment disappears

Before replying publicly, Clean Links checks the current post or comment on
Reddit. It skips replies if the original is already removed, marked as spam or
unavailable. If the author has edited the text, the bot uses the current links.

If the author deletes the original, a moderator removes it or AutoModerator
filters it, Clean Links edits its own direct reply in place. The notice replaces
everything in that reply, including link labels, URLs and any custom footer.

> [RETRACTED] The original post is gone, so I cleaned up my own reply.

> [RETRACTED] The original comment is gone, so I cleaned up my own reply.

If the bot cannot save or verify the reply's tracking information immediately
after posting, it tries to replace the reply with a precautionary notice.

> [RETRACTED] I couldn't check if the original post was still visible, so I took my reply back. Doing my best here, I'm just a broom 🧹

> [RETRACTED] I couldn't check if the original comment was still visible, so I took my reply back. Doing my best here, I'm just a broom 🧹

This applies to replies made after the update, even if moderators later change
the app settings. Reddit delivers
[these events asynchronously](https://developers.reddit.com/docs/capabilities/server/trigger-events),
so a reply may remain visible briefly. Approving the original later does not restore
the links.

## Moderation Modes

### 1. Comment with cleaned links (default)

The bot replies publicly with cleaned versions of tracked URLs. Original content is untouched.

**Best for:** Communities that want visible transparency about link hygiene.

### 2. Report to mods

The bot reports the post or comment to the mod queue with a configurable reason. No public comment is posted. This is the quietest mode — users never see any bot activity.

**Best for:** Large communities, communities that want zero bot noise, or moderators who want to review tracked URLs before taking action.

### 3. Remove posts and comment cleaned links

The bot removes the post and replies with the cleaned link. Only applies to posts — comments are never removed.

Clean Links ignores its own confirmed removal in this mode. If Reddit later
reports that the author deleted the post, Clean Links withdraws its reply.

**Best for:** Communities with strict link policies where tracked URLs should not stay visible.

### 4. Dry run / logs only

The bot detects tracked URLs and logs what it would do, but takes no action. No comments, no reports, no removals.

**Best for:** Testing the app after installation, or auditing link hygiene before choosing a mode.

### How to choose

| Priority | Recommended mode |
|----------|-----------------|
| Zero noise, mod-only workflow | `report_to_mods` |
| Transparent, visible cleaning | `comment` |
| Strict enforcement | `remove_posts` |
| Testing / evaluation | `dry_run` |

## Tracked Parameters

Removed by default:

- `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, `utm_id`
- `fbclid` (Facebook), `gclid` (Google), `msclkid` (Microsoft)
- `igsh` (Instagram)
- `ref_src`, `tracking_id`, `mc_cid`, `mc_eid`, `s_id`

Domain-scoped (only stripped on matching sites):

- `si` — YouTube, Spotify only
- `ref` — Amazon only
- Session/sensitive: `session`, `sessionid`, `session_id`, `sid`, `phpsessid`, `jsessionid`, `referrer`, `click_id`, `clickid`

Custom parameters can be added via settings.

## Settings

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| mode | select | comment | Moderation mode |
| scan_selftext | boolean | true | Scan post body text for URLs |
| scan_link_posts | boolean | true | Scan link post URLs |
| scan_comments | boolean | true | Scan comment bodies for URLs |
| comment_on_posts_only | boolean | false | In comment mode, only reply to posts (not comments) |
| ignore_bots | boolean | true | Skip bot accounts (name-based heuristic) |
| ignore_automoderator | boolean | true | Skip AutoModerator |
| max_links_per_item | number | 10 | Max cleaned links per action |
| compact_above | number | 5 | Use compact summary when link count exceeds this |
| custom_tracking_params | string | "" | Additional params to strip (comma separated) |
| allowlist_domains | string | "" | Only process these domains |
| denylist_domains | string | "" | Ignore these domains |
| include_footer | boolean | true | Add explanation footer to bot comments |
| custom_footer_message | paragraph | "" | Custom text that replaces the default footer note (Markdown + placeholders) |
| notify_author | boolean | false | Also send the explanation to the author by private message |
| report_reason | string | (default) | Reason string for report_to_mods mode |

## Custom footer message

By default, bot comments end with a short generic note:

```
---
*Tracking parameters were removed from the original URL(s).*
```

Most users strip tracking params **involuntarily** — they hit the platform's
*share* button, paste the result, and have no idea why a link looks "off". The
`custom_footer_message` setting lets moderators replace that generic note with
their own explanation, so users learn how to avoid the issue without a manual
mod-mail follow-up.

Example custom message:

```
---
Heads up — your link contained tracking parameters, so here's a clean version.
This usually happens when you use the in-app **Share** button. Next time, copy
the URL straight from your browser's address bar and it'll stay clean. Thanks!
```

Notes:

- Applies to **comment** and **remove_posts** modes (the modes that post a reply).
- Requires `include_footer` to be enabled. When the message is empty, the
  default note is used.
- Supports Markdown, since Reddit comments render Markdown.

### Placeholders

The custom message (and the DM message below) supports placeholders that are
expanded per action:

| Placeholder | Expands to |
|-------------|-----------|
| `{author}` | `u/<username>` of the post/comment author (or "the author") |
| `{subreddit}` | `r/<name>` of the community (or "this community") |
| `{count}` | number of cleaned links in this action |
| `{cleaned_link}` | the user's actual **first** cleaned URL |
| `{dirty_link}` | the user's actual **first** original (dirty) URL |
| `{cleaned_links}` | newline-separated list of the cleaned URLs |
| `{dirty_links}` | newline-separated list of the original (dirty) URLs |

The singular `{cleaned_link}` / `{dirty_link}` let you tailor instructions to
the user's real, immediate link instead of a confusing mockup. For example:

> Your link `{dirty_link}` had a tracking tag. The clean version is
> `{cleaned_link}` — copy that one from your browser's address bar next time.

Example: `Hi {author}, we cleaned {count} link(s) in {subreddit}:\n{cleaned_links}`

Unknown placeholders are left as-is, so a stray `{` never eats your text.

## Notify the author by private message

Most users never see the public bot comment — they post, move on, and only find
out something was off when a moderator mod-mails them. Enabling `notify_author`
sends the author a **subreddit private message** with the cleaned links and your
custom message (or a default explanation when none is set).

- Applies to **comment**, **remove_posts** and **report_to_mods** modes (not dry run).
- Uses the same placeholders as the custom footer message.
- Sent from the subreddit, so replies land in mod mail.
- Use responsibly — combined with `report_to_mods`, it lets you educate users
  privately with zero public bot noise.

## Anti-spam / Idempotency

Clean Links marks processed and hidden posts and comments in Redis for seven days
to handle repeated or out-of-order events. For public replies it
also stores the parent and reply IDs until retraction. This lets the bot find
older replies without storing any comment text, links or moderation reasons in Redis.

## Migration from v2

If upgrading from the previous 3-mode version:

- **New `report_to_mods` mode** — sends tracked URL detections to the mod queue with no public comment. This is the recommended mode for large or noise-sensitive communities.
- **New `comment_on_posts_only` setting** — in comment mode, the bot can skip replying to comments while still replying to posts.
- **New `compact_above` setting** — when many links are cleaned, the bot uses a shorter summary instead of listing every URL.
- **New `report_reason` setting** — customize the reason string sent to the mod queue.
- **Improved comment formatting** — single vs. multiple link templates, optional compact mode.
- **New `custom_footer_message` setting** — replace the default footer note with a custom explanation tailored to your community (with `{author}`, `{subreddit}`, `{count}`, `{cleaned_links}` placeholders).
- **New `notify_author` setting** — privately message the author the explanation, so users who never see the public comment still learn how to avoid tracking links.
- No change to the principle that **user content is never edited**.
- No change to the principle that **comments are never removed**.
- All existing settings remain compatible.

## Development

```bash
npm install        # install dependencies
npm run type-check # tsc type-check
npm test           # run the Vitest unit suite
npm run dev        # devvit playtest on a test subreddit (requires devvit login)
```

The URL-cleaning, text-extraction, templating and comment-formatting logic are
pure functions with no Devvit dependency, covered by the tests in `test/`. The
Devvit runtime is stubbed in `test/devvit-stub.ts` so the suite runs in plain
Node.

## Contributing

This project is open source and contributions are welcome — bug reports,
feature ideas, and pull requests. Please run `npm run type-check` and
`npm test` before opening a PR.

## License

Released under the [BSD-3-Clause License](LICENSE). © Nathan Catalan
(MisTraleuh).
