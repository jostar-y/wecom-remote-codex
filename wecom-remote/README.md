# WeCom Remote for Antigravity on Windows

You need Antigravity Desktop for Windows, Node.js 22.19+, and a dedicated WeCom intelligent bot in long-connection mode. Runtime dependencies are bundled.

## One-time setup

1. Keep the plugin folder in place and close any running manual listener.
2. Run **start.cmd** once while Antigravity Desktop is open. Enter your own long-connection Bot ID. On later runs you can reuse the saved ID. Pick the default project for new conversations. The paired account can access saved Antigravity chats across projects. The default folder does not limit that access.
3. Leave workspace writes disabled unless you want the phone to be able to select that permission. Enter the bot secret in the masked Windows prompt.
4. After connection, send the displayed six-digit code in a private message to the bot within ten minutes. Send `help` to check the menu. You can close the setup window.
5. On later Windows logins a per-user Startup shortcut launches a watcher. Every three seconds it checks for Antigravity Desktop. The listener starts when Desktop runs and stops when the app process exits. A Windows mutex prevents duplicate listeners.

| Local file | Purpose |
|---|---|
| start.cmd | Set up, update credentials or reset pairing |
| status.cmd | Show connection state and pending code on the computer |
| update-secret.cmd | Enter a matching Bot ID and Secret together or scan to create a new bot before pairing |
| pair.cmd | Generate a replacement code while unpaired |
| check.cmd | Test the WeCom WebSocket without subscribing |
| disable.cmd | Remove automatic startup and the active encrypted secret. Run before uninstalling |

## Phone commands

Send `queue status` to count pending messages on the selected Desktop thread. An empty queue can mean work has already started. If delivery is uncertain, check the thread before resending.

Send plain text to the current thread. Use a space before arguments. Select a card option or send `select 1`. Quote a previous result to route a message back to that thread. A normal message during work queues another turn. Use `steer message` to add instructions to the current turn.

| Command | Effect |
|---|---|
| `ls [workspace]` | Recent threads and selection cards |
| `h [keyword]` | Search saved thread titles and previews |
| `n / nb [mode] [workspace] [message]` | Start a persistent Antigravity conversation |
| `select 1 [message]` | Select a numbered result |
| `cd [name]` | Choose the default folder |
| `steer message` | Add instructions to the current turn |
| `goal [objective]` | Set or inspect a Codex goal. Also supports edit, pause, resume, clear |
| `model [keyword]` | Choose an Antigravity model (`flash`, `flash_lite`, `pro`) |
| `think [level]` | Choose a supported reasoning effort |
| `mode [name]` | Select standard, minimal, ptc or cordis before the first message |
| `perm [preset]` | Select read-only, or workspace-write if enabled locally |
| `compact` | Request Codex context compaction |
| `art` | Retrieve eligible generated files |
| `recap` | Show the most recent finished turn |
| `remote / mute` | Resume or mute automatic notifications across all projects. This setting survives restarts. |
| `status / stop` | Inspect or interrupt bridge-managed work |
| `restart / help` | Reconnect the bridge or show commands |

Send an image or a file first and add instructions within five minutes. WeCom attachments are stored locally and passed as file paths. Antigravity must have access to those paths. Supported file types include HTML, Markdown, PDF, DOCX, XLSX, PPTX, PNG and SVG.

## Working with Antigravity

- The bridge connects to the local Antigravity language server via `ConversationService` HTTP+JSON and sends follow-up messages with `agentapi send-message --as-user`.
- `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` are synced automatically into `%LOCALAPPDATA%\AntigravityWeCom\runtime-env.json` by the `SessionStart` hook.
- Sending `stop` from WeCom clears queued messages and writes a cancel marker intercepted by the `PreToolUse` hook (`cancel-hook.mjs`).
- You may need a new Antigravity session to see the `wecom_remote_status` tool.

## Optional heartbeat inbox

Ordinary messages use the selected conversation without a heartbeat. To opt into the separate `hb` inbox, set `WECOM_HEARTBEAT_THREAD_ID` to the same thread UUID for the listener and its MCP process, then restart them. This does not create a scheduled task.

## Local data

The current Windows account protects the saved credential using DPAPI. The folder %LOCALAPPDATA%\AntigravityWeCom contains pairing state, runtime connection env, inbound files, pending replies, and routing data. These can contain private information. Resetting the pairing archives previous state locally. Disabling retains local history and archives. Treat this PC and the paired WeCom account as trusted. Only use a dedicated bot. Do not share your code or secret.

## Changing bots

Before pairing, run `update-secret.cmd` to enter a matching Bot ID and Secret or scan a QR code with WeCom to create a new bot. The QR code expires after five minutes. Creating a bot replaces the active bot configuration and keeps your project and workspace permissions. Send the pairing code only to the newly connected bot.
