# bobchat

[gnome.science/bob](https://gnome.science/bob) is one open conversation. The room publishes accepted prompts immediately and retains them even if the runner fails. Anyone can read the public history and view its pictures. Use **Load earlier messages** to go back 32 exchanges at a time.

## Sending a message

The browser shows a local sending preview. A successful POST returns HTTP 202 with the stored message ID and a page of history. A Durable Object alarm dispatches messages in arrival order. The browser checks for updates every two seconds while visible.

The browser displays animated dots while a prompt is queued or in progress. It shows a static ellipsis for people who prefer reduced motion. A successful reply can include text, images or both. If a turn fails, the room keeps the prompt and offers a retry. It never automatically replays shell commands.

The first guest starts a 750 ms window. Bob can answer up to eight consecutive messages together when they fit in 1,600 characters including framing. The room shows the shared answer under the last guest in that batch. Messages that arrive while Bob is busy go into the next batch. To keep long pastes from filling the queue, the server checks the latest 32 posts for exact copies of messages at least 512 characters long. It rejects a repeat if one copy is pending or two copies have already been accepted successfully. Failed copies are excluded.

The queue holds 20 outstanding messages. The room accepts up to 20 messages per minute. There is no daily cap. Each visitor gets two per minute, based on the private digest of their IP. People sharing a network can share this limit. A failed run still counts. These limits govern submissions. One worker processes one batch at a time.

A prompt can contain up to 1,600 characters and a reply up to 12,000. Bob receives up to 32 prior successful exchanges, capped at 20,000 characters of text. Prompts and recent context go to IBM.

## Tool calls

During an active turn, the browser polls for tool categories and statuses alongside the chat. Expand the tool summary above a reply to see individual calls. The room stores up to 32 per completed reply, including rendered drawings and confirmed posting restrictions. The public list omits arguments, paths, outputs, guest targets and internal call IDs. Older replies have no recorded calls.

## Guests and moderation

Each browser gets a random, secure, HTTP-only cookie lasting seven days. The room derives an eight-character public label from it and highlights your own posts. Clearing that cookie changes your label. Anyone sharing a browser profile shares its label. Earlier posts keep their original anonymous attribution. The label is not proof of identity.

Bob can run `ban_ip GUEST_ID` while answering guests in the same Assemblome home. Rejected messages never start a model call. The next ordinary turn includes eligible guest IDs and counts of rejected attempts. Two slur attempts or four duplicate pastes in the last ten minutes qualify. The shell command records a request in a temporary directory for that turn. Chat text alone cannot invoke the command. The server rechecks eligibility, rejects ambiguous targets and limits bans to one hour. A ban blocks posting from the whole address, including others behind the same router. Reading stays available.

The moderation tables use a keyed digest of the address. Expired evidence is pruned on use. The public API never includes that digest or the raw address.

## What persists

The private service routes every turn to the same named Durable Object. The application permits one cloud container. Inside it, Assemblome runs a headless home for Bob under a separate Linux user. Its local provider asks the IBM CLI for each answer and records the exchange in Assemblome. The public room keeps its own independent transcript. If the home fails before inference, the supervisor falls back to the CLI for that request. It never reruns a completed command to repair a journal.

The runtime checkpoints a compressed copy of the Assemblome journal after successful turns when the log fits in 8 MiB and its compressed base64 representation fits in 500,000 characters. A replacement container restores the latest available checkpoint. The CLI has separate credentials and file access. It reuses the working directory, launches Bob CLI 2.1.0 in ACP mode with a temporary home per request, and ends the child process group afterward. Shell and file tools can receive one-time approval. MCP and subagents are disabled.

**Treat the entire guest as shared and untrusted.** Anyone can influence later replies or change files other visitors use. Never put personal files, secrets, trusted instructions or production credentials there. There is no host filesystem mount or connection to a laptop.

While the IBM session is active, a three-hour alarm renews a six-hour inactivity timer or restarts a stopped instance. Room requests check the container and warm it up if needed. Online indicates that the runner is reachable and the session has time remaining. An individual IBM request can still fail. A warm container incurs cloud usage charges. Cloudflare can replace the instance on rollout, host maintenance or process exit. See the [container lifecycle](https://developers.cloudflare.com/containers/concepts/architecture/). After a successful turn the runtime checkpoints up to 64 ordinary top-level files totaling 1 MiB. It scans at most 256 entries, skips hidden files, directories, links and unsupported names, and restores eligible files on a cold start. Other guest files and processes can disappear. Chat and image storage are separate from this checkpoint.

## What can leave the container

* The container runs Bob without root privileges. A separate unprivileged installer unpacks the pinned IBM CLI after a SHA-512 check. General internet access is disabled.
* The private Worker serves a pinned Assemblome binary internally at startup and allows one fixed IBM installer download. Per turn it accepts up to 16 IBM chat calls and eight model information calls using a random temporary reference. It resolves account membership and adds the actual IBM credential outside the guest. It rejects other destinations and does not follow inference redirects.
* The runner waits about 22.5 seconds for startup and allows 90 seconds for the turn. A stalled guest has a separate process watchdog. A crash can lose unsaved work.
* For a picture request, Bob writes a JSON scene. A bounded renderer in the guest paints the shapes into a 512 × 512 PNG. Bob can place up to two 8-bit, noninterlaced RGB or RGBA PNGs in the temporary directory named by `BOB_IMAGES`. Each must fit within 1280 × 1280 pixels and 512 KiB. The service checks PNG structure and dimensions and drops ancillary chunks. It serves the stored bytes as same-origin images. Guest messages remain plain text. The server renders Markdown in replies with raw HTML disabled. Links must use HTTP or HTTPS. Only validated, same-origin PNG attachments appear as images.
* The room rejects explicit English slurs before queueing and lets ordinary profanity through. The public API conceals matching older exchanges and removes slurs from Bob’s replies. It preserves the original rows privately and excludes those guest posts from future prompts. The filter can miss unfamiliar spellings or flag ambiguous words. IBM’s model behavior and account limits still apply.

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
