# Bob public room

[gnome.science/bob](https://gnome.science/bob) is one open conversation. The room publishes accepted prompts immediately and retains them even if the runner fails. Anyone can read all exchanges and images. Use **Load earlier messages** to go back 32 exchanges at a time.

## Sending a message

The browser shows a local sending preview. A successful POST returns HTTP 202 with the stored message ID and a page of history. A Durable Object alarm dispatches messages in arrival order. The browser checks for updates every two seconds while visible.

The browser displays animated dots while a prompt is queued or in progress. It shows a static ellipsis for people who prefer reduced motion. A successful reply can include text, images or both. If a turn fails, the room keeps the prompt and offers a retry. It never automatically replays shell commands.

The queue holds 20 outstanding requests, including the one in flight. The room accepts up to 20 attempts per minute and 100 per 24-hour window. Each visitor gets two per minute, based on an hourly hash of their IP. People sharing a network can share this limit. A failed run still counts. These limits govern submissions. One worker processes one prompt at a time.

A prompt can contain up to 1,600 characters and a reply up to 12,000. Bob receives up to 32 prior successful exchanges, capped at 20,000 characters of text. Prompts and recent context go to IBM.

## What persists

The private service routes every turn to the same named Durable Object. The application permits one cloud container. It reuses the working directory, launches Bob CLI 2.1.0 in ACP mode with a temporary home per request, and ends the child process group afterward. Shell and file tools can receive one-time approval. MCP and subagents are disabled.

**Treat the entire guest as shared and untrusted.** Anyone can influence later replies or change files other visitors use. Never put personal files, secrets, trusted instructions or production credentials there. There is no host filesystem mount or connection to a laptop.

While the IBM session is active, a three-hour alarm renews a six-hour inactivity timer or restarts a stopped instance. Room requests check the container and warm it up if needed. Online indicates that the runner is reachable and the session has time remaining. An individual IBM request can still fail. A warm container incurs cloud usage charges. Cloudflare can replace the instance on rollout, host maintenance or process exit. See the [container lifecycle](https://developers.cloudflare.com/containers/concepts/architecture/). After a successful turn the runtime checkpoints up to 64 ordinary top-level files totaling 1 MiB. It scans at most 256 entries, skips hidden files, directories, links and unsupported names, and restores eligible files on a cold start. Other guest files and processes can disappear. Chat and image storage are separate from this checkpoint.

## What can leave the container

* The container runs Bob without root privileges. A separate unprivileged installer unpacks the pinned IBM CLI after a SHA-512 check. General internet access is disabled.
* The private Worker allows one fixed installer download at startup. Per turn it accepts up to 16 IBM chat calls and eight model information calls using a random temporary reference. It resolves account membership and adds the actual IBM credential outside the guest. It rejects other destinations and does not follow inference redirects.
* The runner waits about 22.5 seconds for startup and allows 58 seconds for the turn. A stalled guest has a separate process watchdog. A crash can lose unsaved work.
* The runner adds drawing instructions for image-related prompts. Bob can place up to two 8-bit, noninterlaced RGB or RGBA PNGs in the temporary directory named by `BOB_IMAGES`. Each must fit within 1280 × 1280 pixels and 512 KiB. The service checks PNG structure and dimensions and drops ancillary chunks. It serves the stored bytes as same-origin images. The browser renders replies as plain text. It does not render arbitrary HTML or load model-supplied image URLs.
* The app adds no topical filter. IBM's model behavior and account limits still apply.

## Check and deploy

From this directory with Node 24, run the tests and preview both bundles without starting Bob.

```sh
npm ci
npm test
npm run check
npm run check:runner
```

Deploy the private runtime with `npm run deploy:runner`, then the public Worker with `npm run deploy`. The runtime has no public routes. The public Worker owns only `/bob` and `/bob/*`. A running container may keep its old startup script until it restarts.

Set the private runtime's `SESSION` secret through protected input. Its JSON fields are `token` (a short-lived IBM access token) and `until` (Unix seconds). Keep refresh credentials out of both Workers. The room becomes read-only when credentials are missing or have 100 seconds or less remaining. Expiry stops the container at the next scheduled check. The transcript stays readable.

`GET /bob/room` returns session readiness and the latest page in chronological order. For older messages, request `?before=ID` with the first visible ID until `hasOlder` is false. For updates use `?after=ID` and repeat while `hasNewer` is true. Both cursors are exclusive. While any message is pending, start polling one ID before the earliest pending message so changes to that row appear in place.
