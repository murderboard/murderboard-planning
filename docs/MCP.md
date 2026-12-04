# Connecting agents (MCP)

`apps/mcp` is an [MCP](https://modelcontextprotocol.io) server. It lets Claude and other agents query the plan directly: the outline, cards, beats, what the reader knows at any point, chapter briefings, the timeline and continuity issues. It also lets them save a brainstorm into the plan as you talk: new cards with facts and notes, findings, connections, placements, structure and timeline events. See the README for the tool list.

It uses the same database as the app, through `packages/core`, so it always sees the current plan and its changes show up in the app (switch back to the tab and it reloads). The web app doesn't need to be running.

The server speaks MCP over **stdio**: the client launches it as a local process. That decides who can use it.

| Client | Works? |
| --- | --- |
| Claude Code in this repo | Yes, automatically |
| Claude Code in another folder | Yes, add it once |
| Claude desktop app (Chat tab), Cursor, VS Code and other local MCP clients | Yes, with a config entry |
| claude.ai in a browser, Claude mobile apps | No. They only connect to remote servers over HTTPS. See [Remote access](#remote-access-not-built) |

Below, `/path/to/murderboard-planning` means the absolute path to this repo.

## Claude Code

**In this repo:** `.mcp.json` registers the server. Claude Code asks you to approve it the first time you start a session here.

**From another folder:**

```bash
claude mcp add murderboard -- /path/to/murderboard-planning/node_modules/.bin/tsx /path/to/murderboard-planning/apps/mcp/src/server.ts
```

Add `--scope user` to make it available in every folder.

## Claude desktop app and other local clients

1. In the Claude desktop app, open **Settings → Developer → Edit Config**. This opens `claude_desktop_config.json`.
2. Add the server:

   ```json
   {
     "mcpServers": {
       "murderboard": {
         "command": "/path/to/murderboard-planning/node_modules/.bin/tsx",
         "args": ["/path/to/murderboard-planning/apps/mcp/src/server.ts"],
         "env": { "PATH": "/opt/homebrew/bin:/usr/bin:/bin" }
       }
     }
   }
   ```

3. Quit and reopen the app. The tools show up under the tools/connectors menu in a chat.

Other clients (Cursor, VS Code, …) take the same `command`, `args` and `env` in their own MCP settings.

Why the config looks like this:

- **Absolute paths everywhere.** Desktop apps don't start in this repo, so relative paths and a bare `npx tsx` won't resolve.
- **`PATH` is set by hand.** Apps opened from the Dock don't load your shell profile, so `tsx` can't find `node` unless you tell it where node lives. `/opt/homebrew/bin` is Homebrew on Apple silicon. Run `dirname $(which node)` to get yours, for example an nvm folder.
- **`MURDERBOARD_DB`** can go in `env` too, to point at a database folder other than `data/pglite` (or set `DATABASE_URL` for a Postgres server).

## Checking it works

Ask something like "what does the reader know at the end of Chapter 1?" The client should call `what_audience_knows`.

If the server doesn't start:

- **Claude desktop app:** read the logs in `~/Library/Logs/Claude/mcp-server-murderboard.log`.
- **Anywhere:** run the `command` and `args` from your config in a terminal. You should see `murderboard MCP server ready (db: …)`, and then it waits for input. Stop it with Ctrl-C. An error there is the real problem: usually a wrong path, `npm install` not run, or node not on `PATH`.

## What agents can change

Agents can add and edit, but never delete. Each write goes through the same checks as the app and is recorded in the changelog. Changes to anything readers have already seen (published beats) are refused, with a message to make the change in the app. `create_card` refuses a name or alias already in use unless the agent says the card really is a different one, so a long conversation adds to existing cards instead of duplicating them.

To brainstorm, just talk: "Person A was struggling with addiction; that should be its own finding, surfaced in chapter 2." The agent can find the ids it needs with `get_outline` and `list_cards`. Most clients ask before running a tool that changes something.

To turn writing off, set `MURDERBOARD_MCP_READONLY=1` in the server's environment (the `env` block of your client config). Only the read tools are offered then.

## The answer key

Some tools return the answer key: true readings, private notes, who the culprit is. These are `get_card`, `get_beat_plan`, `get_chapter_briefing` and `get_timeline`. `what_audience_knows` never does. The server tells clients which is which.

Anything a tool returns goes to the model provider like the rest of the chat. Keep that in mind before connecting a client you don't otherwise trust with the plan.

## Remote access (not built)

claude.ai on the web and the mobile apps can only use servers reachable at a public HTTPS URL. Supporting them would need:

1. **An HTTP transport.** The MCP SDK includes Streamable HTTP, so this is a small change to `apps/mcp/src/server.ts`.
2. **A public address.** Either a tunnel to this machine (Cloudflare Tunnel, ngrok), which works only while the laptop is on, or hosting the server and database somewhere.
3. **Authentication.** There is no login today, and the plan includes the answer key, so it must not be exposed without auth. claude.ai custom connectors expect OAuth. A plain bearer token is enough for clients that let you set headers.

Until then, use the desktop app or Claude Code.
