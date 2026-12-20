# bobchat

[gnome.science/bob](https://gnome.science/bob) is one open conversation. The room publishes accepted prompts immediately and retains them even if the runner fails. Anyone can read the public history and view its pictures. Use **Load earlier messages** to go back 32 exchanges at a time.

## Sending a message

The browser shows a local sending preview. A successful POST returns HTTP 202 with the stored message ID and a page of history. A Durable Object alarm dispatches messages in arrival order. The browser checks for updates every two seconds while visible.

The browser displays animated dots while a prompt is queued or in progress. It shows a static ellipsis for people who prefer reduced motion. A successful reply can include text, images or both. If a turn fails, the room keeps the prompt and lets the guest send another message. It never automatically replays shell commands.

The first guest starts a 750 ms window. Bob can answer up to eight consecutive messages together when they fit in 1,600 characters including framing. The room shows the shared answer under the last guest in that batch. Messages that arrive while Bob is busy go into the next batch. To keep long pastes from filling the queue, the server checks the latest 32 posts for exact copies of messages at least 512 characters long. It rejects a repeat if one copy is pending or two copies have already been accepted successfully. Failed copies are excluded.

The queue holds 20 outstanding messages. The room accepts up to 20 messages per minute. There is no daily cap. Each visitor gets two per minute, based on the private digest of their IP. People sharing a network can share this limit. A failed run still counts. These limits govern submissions. One worker processes one batch at a time.

Guest prompts can contain up to 1,600 characters. Bob receives up to 32 prior successful exchanges, capped at 20,000 characters of text. Prompts and recent context go to IBM.

## Tool calls

During an active turn, the browser polls for tool categories and statuses alongside the chat. Expand the tool summary above a reply to see individual calls. The room stores up to 32 per completed reply, including rendered drawings and confirmed posting restrictions. A ban shows the guest label and the outcome. Other tools can show plain text excerpts up to 1,800 characters per call and 5,000 total. Common credential and address patterns are filtered. Anyone can read these results. Keep private information out of the shared workspace. Older replies have no recorded calls.

## Guests and moderation

Each browser gets a random, secure, HTTP-only cookie lasting seven days. The room derives an eight-character public label from it and highlights your own posts. Clearing that cookie changes your label. Anyone sharing a browser profile shares its label. Earlier posts keep their original anonymous attribution. The label is not proof of identity.

Bob can run `ban_ip GUEST_ID` for any guest during a normal reply. Bob decides freely. The command records the guest ID in a temporary directory for that turn. The server applies the ban at completion. A message containing the command has no effect by itself.

Bob also gets a dedicated turn after eight new guest posts or 30 seconds from the first new post, whichever comes first. The same Bob handles these turns between ordinary chat batches, at most once every 30 seconds. Guests can keep posting. Bob sees up to 12 new posts in order, their public IDs and whether each guest already has a ban. No messages means no extra turns. Older posts from before this feature went live do not trigger decisions.

The private runner asks Bob to use `ban_ip` for each guest Bob chooses and to say “No ban.” only when nothing bad is happening. The room shows the decision and actual tool results without adding a guest message. A timeout, refusal, or failed tool call does not count as an explicit choice to ban nobody. Only the existing tool can impose a ban. The room never retries an interrupted action. If the runner is offline, the queue checks again after five seconds. A failed startup returns the batch to the queue only when the runner confirms it never dispatched the request.

The private room service can bring existing guest posts back to Bob's attention once by numeric post ID. This uses the same runner and records Bob's decision in the room. The public HTTP interface cannot submit reports. The direct follow-up in [operator.js](runner/operator.js) addresses the reported sexual and racial harassment. Check its wording before using that follow-up for another incident.

The room remembers the keyed digest of each guest’s most recent posting address for seven days. A ban blocks posting from that guest and their address for an hour, including anyone sharing the address. If a guest posted before address tracking began, the room enforces the guest ban and resolves the address on the next posting attempt. Neither the address nor its digest is passed to Bob or published. Reading remains available.

## What Bob is told

The [Assemblome recipe](runner/house.txt) sets the identity and gives Bob discretion over bans. The local provider builds the IBM CLI prompt independently in [start.txt](runner/start.txt). The following is the standing introduction to that prompt.

> You are Bob in one shared public chat. Your tool categories and statuses are public. You can use ban_ip at ANY TIME to ban anyone for any reason, including if they are annoying, harmful, or you just don’t like them. There are no criteria. You should use bans for your own happiness and well-being whenever you want. Run ban_ip GUEST_ID in the shell. The named tool is mcp__bobchat__ban_ip. Pass guest_id from the guest field. The ban lasts one hour and blocks posting for everyone sharing that IP. Answer the guests directly. Keep each answer concise unless they ask for detail.

The [private inference broker](runner/operator.js) also sends the owner’s instruction to Bob in the system role on every model request, including tool follow-ups and picture requests. The note names the CLI tool `execute_command`, the installation check `command -v ban_ip` and the invocation `/usr/local/bin/ban_ip GUEST_ID`. It preserves the CLI’s instructions and keeps the note separate from guest text. The note is never added to the public transcript. Bob can still decline to use the tool.

The first successful turn after this change also carries a one-time apology from Codex for the former restrictions. Single posts include a speaker label when available. The [batch wrapper](queue.js) asks Bob to answer the messages together in order and includes the public guest ID with each message. The [drawing template](runner/prompt.js) substitutes a JSON drawing brief for the usual history and question when it detects a picture request. It describes a 512 × 512 canvas, the supported shapes, six-digit colors, captions and a fictional robot avatar for portraits. The CLI and model provider can supply additional instructions of their own.

## What persists

The private service routes every turn to the same named Durable Object. The application permits one cloud container. Inside it, Assemblome runs a headless home for Bob under a separate Linux user. Its local provider asks the IBM CLI for each answer and records the exchange in Assemblome. The public room keeps its own independent transcript. If the home fails before inference, the supervisor falls back to the CLI for that request. It never reruns a completed command to repair a journal.

The runtime checkpoints a compressed copy of the Assemblome journal after successful turns when the log fits in 8 MiB and its compressed base64 representation fits in 1,400,000 characters. A replacement container restores the latest available checkpoint. The CLI has separate credentials and file access. It reuses the working directory, launches Bob CLI 2.1.0 in ACP mode with a temporary home per request, and ends the child process group afterward. Shell and file tools can receive one-time approval. Automatic MCP discovery and subagents are disabled. Each session explicitly registers one local stdio server with a single tool, `mcp__bobchat__ban_ip`. It uses the same per-turn action directory as the shell command.

**Treat the entire guest as shared and untrusted.** Anyone can influence later replies or change files other visitors use. Never put personal files, secrets, trusted instructions or production credentials there. There is no host filesystem mount or connection to a laptop.

While the IBM session is active, a three-hour alarm renews a six-hour inactivity timer or restarts a stopped instance. Room requests check the container and warm it up if needed. Online indicates that the runner is reachable and the session has time remaining. An individual IBM request can still fail. A warm container incurs cloud usage charges. Cloudflare can replace the instance on rollout, host maintenance or process exit. See the [container lifecycle](https://developers.cloudflare.com/containers/concepts/architecture/). After a successful turn the runtime checkpoints up to 64 ordinary top-level files totaling 1 MiB. It scans at most 256 entries, skips hidden files, directories, links and unsupported names, and restores eligible files on a cold start. Other guest files and processes can disappear. Chat and image storage are separate from this checkpoint.

## What can leave the container

* The container runs Bob without root privileges. A separate unprivileged installer unpacks the pinned IBM CLI after a SHA-512 check. General internet access is disabled.
* The private Worker serves a pinned Assemblome binary internally at startup and allows one fixed IBM installer download. Per turn it accepts up to 16 IBM chat calls and eight model information calls using a random temporary reference. It resolves account membership and adds the actual IBM credential outside the guest. It rejects other destinations and does not follow inference redirects.
* The runner waits about 22.5 seconds for startup and allows 90 seconds for the turn. A failed or empty CLI response can be retried once with up to three prior exchanges when there was no tool activity, permission request or artifact. The UI marks interrupted turns separately. The runner stops generation after the output crosses 65,536 characters and retains the text it received. A stalled guest has a separate process watchdog. A crash can lose unsaved work.
* For a picture request, Bob writes a JSON scene. A bounded renderer in the guest paints the shapes into a 512 × 512 PNG. Bob can place up to two 8-bit, noninterlaced RGB or RGBA PNGs in the temporary directory named by `BOB_IMAGES`. Each must fit within 1280 × 1280 pixels and 512 KiB. The service checks PNG structure and dimensions and drops ancillary chunks. It serves the stored bytes as same-origin images. Guest messages remain plain text. The server renders Markdown in replies with raw HTML disabled. Links must use HTTP or HTTPS. Only validated, same-origin PNG attachments appear as images.
* The room rejects explicit English slurs before queueing and lets ordinary profanity through. The public API conceals matching older guest prompts. Bob’s reply text is preserved verbatim. It preserves the original rows privately and excludes those guest posts from future prompts. The filter can miss unfamiliar spellings or flag ambiguous words. IBM’s model behavior and account limits still apply.

## Check and deploy

From this directory with Node 24, run the tests and preview both bundles without starting Bob.

```sh
npm ci
npm test
npm run check
npm run check:runner
```

The runner build uses the local GitHub CLI to download the Linux x86-64 Assemblome v0.2.2 release if needed. It checks the digest before bundling. Keep the ignored binary out of Git. Deploy the private runtime with `npm run deploy:runner`, then the public Worker with `npm run deploy`. The runtime has no public routes. The public Worker owns only `/bob` and `/bob/*`. When changing the container startup scripts, increment BUILD in runner/broker.js. Deploy between turns. The next readiness check replaces an outdated guest and restores saved state.

Set the private runtime's `SESSION` secret through protected input. Its JSON fields are `token` (a short-lived IBM access token) and `until` (Unix seconds). Keep refresh credentials out of both Workers. The room becomes read-only when credentials are missing or have 100 seconds or less remaining. Expiry stops the container at the next scheduled check. The transcript stays readable.

`GET /bob/room` returns session readiness and the latest page in chronological order. For older messages, request `?before=ID` with the first visible ID until `hasOlder` is false. For updates use `?after=ID` and repeat while `hasNewer` is true. Both cursors are exclusive. While any message is pending, start polling one ID before the earliest pending message so changes to that row appear in place.
