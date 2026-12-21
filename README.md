# WeCom Remote for Antigravity

Use a private WeCom chat to select a saved Antigravity conversation, send a task, follow progress, and receive the result on your phone. This branch adapts the original Codex WeCom bridge to Antigravity's documented `ConversationService` HTTP+JSON API, `agentapi` CLI, and local `transcript.jsonl` logs.

**Branch `antigravity`** · Windows · Node.js 22.19+ · Antigravity Desktop

**Automatic notifications** — Once paired, the listener forwards new final replies from top-level conversations (including archived conversations) to the paired WeCom user. Send `mute` to pause or `remote` to resume.

## How it connects

The bridge resolves Antigravity runtime settings from `%LOCALAPPDATA%\AntigravityWeCom\settings.json` or environment variables:

| Setting / Env | Purpose |
|---|---|
| `ANTIGRAVITY_LS_ADDRESS` | Local language server address (`host:port`) for `ConversationService` |
| `ANTIGRAVITY_CSRF_TOKEN` | CSRF token sent via `x-antigravity-csrf-token` |
| `ANTIGRAVITY_AGENTAPI_EXE` | Path to `language_server.exe` (used for `agentapi send-message --as-user`) |
| `ANTIGRAVITY_APP_DATA_DIR` | Antigravity app data dir (defaults to `~/.gemini/antigravity`) |
| `ANTIGRAVITY_PROJECT_ID` | Optional default project ID for new conversations |

Runtime data, pairing state, and attachments are stored under `%LOCALAPPDATA%\AntigravityWeCom`. Keep that folder private.

## Install & start

Run from the repository root while Antigravity is open (or inside an Antigravity terminal where the env vars above are populated):

```powershell
.\wecom-remote\start.cmd
```

Enter your WeCom long-connection Bot ID and Secret at the local prompts, then send the six-digit pairing code to the bot in a private chat within ten minutes.

## Architecture

- `wecom-remote/lib/antigravity-client.mjs` — `ConversationService` Connect HTTP+JSON client (`ListConversations`, `GetConversation`, `CreateConversation`, `UpdateConversation`, `DeleteConversation`) and `agentapi` CLI wrapper (`send-message --as-user`).
- `wecom-remote/lib/antigravity-transcript.mjs` — Parses local `brain/<id>/.system_generated/logs/transcript.jsonl` into turns, tool calls, usage, and `recap.mjs`-compatible events.
- `wecom-remote/lib/antigravity-host.mjs` — WeCom Remote `host` adapter bridging session listing, creation, message sending, turn watching, queuing, model selection (`flash`, `flash_lite`, `pro`), unarchiving, and recaps.
- `wecom-remote/lib/antigravity-notifications.mjs` — Polls active and archived conversations and forwards newly completed assistant replies without duplicating phone-initiated turns.
- `wecom-remote/lib/core/*` — Shared WeCom transport, pairing, cards, and command router reused from the Codex bridge.

## Try it in WeCom

| Send | Result |
|---|---|
| `help` | View the command menu |
| `ls` | Select a saved conversation |
| `n` | Start a new conversation |
| `status` | Check the current task |
| `recap` | Read the last completed exchange |
| `model` | Switch between `flash`, `flash_lite`, and `pro` |
| `mute` / `remote` | Pause or resume automatic notifications |

> **Limitations:** `ConversationService` does not expose a native hard-cancel RPC or context compaction (`/compact`). However, sending `stop` from WeCom immediately clears queued messages, stops the bridge watcher, and writes a cancel marker (`%LOCALAPPDATA%\AntigravityWeCom\cancel-requests.json`, auto-cleared on the next prompt). To block ongoing tool calls immediately when `stop` is sent, add the included `PreToolUse` hook to `~/.gemini/config/hooks.json`:
>
> ```json
> {
>   "wecom-cancel-guard": {
>     "PreToolUse": [
>       {
>         "matcher": "*",
>         "hooks": [
>           {
>             "type": "command",
>             "command": "node <repo>/wecom-remote/cancel-hook.mjs",
>             "timeout": 5
>           }
>         ]
>       }
>     ]
>   }
> }
> ```

## Development & tests

```powershell
npm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for build details.
