# Bob public room

[gnome.science/bob](https://gnome.science/bob) is a shared conversation. Anyone can post and read the full conversation. The room retains every completed prompt and reply. Use **Load earlier messages** above the first visible exchange to go back 32 at a time. Text goes to IBM for inference. Failed submissions never join the transcript.

## What a turn can access

1. The public Worker accepts a text prompt of up to 1,600 characters. A single Durable Object serializes turns, holds the transcript and counts attempts. Bob receives up to 32 recent complete exchanges per turn, capped at 20,000 characters of prior text. The browser renders plain text.
2. The private Worker starts a fresh Cloudflare container. Bob runs as a non-root user with shell and file tools. Bob CLI 2.1.0 runs in ACP mode with MCP and subagents disabled. The runner accepts one-time tool permissions. It allows about 22.5 seconds for startup and 58 seconds for a response. Files disappear when the turn ends. An alarm handles interrupted requests.
3. The container has general networking disabled. Its HTTPS interceptor allows one pinned Bob package download, four model information requests and eight chat calls. The bootstrap checks the package SHA-512 before unpacking. Treat all container output and tool requests as untrusted.
4. The private Worker authenticates upstream calls. It resolves the IBM account and team outside the container, builds fresh headers and refuses redirects. The guest sees a random reference valid for its own turn. The public Worker has no IBM secret binding.

The room allows 100 attempts per 24-hour window, four per minute overall and two per minute per visitor. The visitor key is derived from the connecting IP and hour. People sharing an IP can share a limit. Replies are limited to 12,000 characters. Shared history can influence future answers.

## Check and deploy

From this directory, install dependencies and check both Workers without starting Bob.

```sh
npm ci
npm test
npm run check
npm run check:runner
```

Deploy the runtime first with `npm run deploy:runner`, then deploy the room with `npm run deploy`. The runtime has no public routes. The public Worker owns only `/bob` and `/bob/*`.

Set the private runtime's `SESSION` secret through protected input. Its JSON fields are `token` (a short-lived IBM access token) and `until` (Unix seconds). Keep refresh credentials out of both Workers. The room becomes read-only when credentials are missing or have 100 seconds or less remaining. Removing the secret stops new turns without deleting the conversation.

Check `GET /bob/room` for readiness, occupancy and history. The first response contains the latest page in chronological order. For older messages, request `?before=ID` with the first visible ID until `hasOlder` is false. For updates, use `?after=ID` with the last visible ID and repeat while `hasNewer` is true. Both cursors are exclusive.
