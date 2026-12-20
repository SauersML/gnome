# Bob public room

[gnome.science/bob](https://gnome.science/bob) is a shared conversation. Anyone can post, and anyone can read the most recent 32 completed exchanges. Text goes to IBM for inference. Never enter secrets.

## What a turn can access

1. The public Worker accepts a text prompt of up to 1,600 characters. A single Durable Object serializes turns, holds the transcript and counts attempts. It sends up to 20,000 characters of recent complete exchanges with each prompt. The browser renders plain text.
2. The private Worker starts a fresh Cloudflare container. Bob runs as a non-root user with shell and file tools. Files disappear when the turn ends. An alarm handles interrupted requests.
3. The container has general networking disabled. Its HTTPS interceptor allows one pinned Bob package download, four model information requests and eight chat calls. The bootstrap checks the package SHA-512 before unpacking. Treat all container output and tool requests as untrusted.
4. The private Worker authenticates upstream calls. It resolves the IBM account and team outside the container, builds fresh headers and refuses redirects. The guest sees a random reference valid for its own turn. The public Worker has no IBM secret binding.

The room allows 100 attempts per 24-hour window, four per minute overall and two per minute per visitor. The visitor key is derived from the connecting IP and hour. These are usage limits, not proof of identity. Shared history can influence future answers.

## Check and deploy

From this directory, install dependencies and check both Workers without starting Bob.

```sh
npm ci
npm test
npm run check
npm run check:runner
```

Deploy the runtime first with `npm run deploy:runner`, then deploy the room with `npm run deploy`. The runtime has no public routes. The public Worker owns only `/bob` and `/bob/*`.

Set the private runtime's `SESSION` secret through protected input. Its JSON fields are `token` (a short-lived IBM access token) and `until` (Unix seconds). Keep refresh credentials out of both Workers. Missing or expiring credentials put the room in read-only mode. Removing the secret stops new turns without deleting the conversation.

Check `GET /bob/room` for readiness, occupancy and history. Any successful message submitted to the public endpoint joins the transcript.
