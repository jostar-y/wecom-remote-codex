# WeCom Remote for Codex on Windows

You need Codex Desktop for Windows, an authenticated Codex CLI, Node.js 22.19+, and a dedicated WeCom intelligent bot in long-connection mode. Runtime dependencies are bundled.

## One-time setup

1. Keep the plugin folder in place and close any running manual listener.
2. Run **start.cmd** once while Codex Desktop is open. Enter your own long-connection Bot ID. On later runs you can reuse the saved ID. Pick the default project for new threads. The paired account can access saved Codex chats across projects. The default folder does not limit that access.
3. Leave workspace writes disabled unless you want the phone to be able to select that permission. Enter the bot secret in the masked Windows prompt.
4. After connection, send the displayed six-digit code in a private message to the bot within ten minutes. Send `help` to check the menu. You can close the setup window.
5. On later Windows logins a per-user Startup shortcut launches a watcher. Every three seconds it checks for Codex Desktop. The listener starts when Desktop runs and stops when the app process exits. Closing a window may leave Codex running in the tray. The plugin status server can also restart a missing watcher. A Windows mutex prevents duplicate listeners.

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
| `n / nb [mode] [workspace] [message]` | Start a persistent Codex thread |
| `select 1 [message]` | Select a numbered result |
| `cd [name]` | Choose the default folder |
| `steer message` | Add instructions to the current turn |
| `goal [objective]` | Set or inspect a Codex goal. Also supports edit, pause, resume, clear |
| `model [keyword]` | Choose a Codex model |
| `think [level]` | Choose a supported reasoning effort |
| `mode [name]` | Select standard, minimal, ptc or cordis before the first message |
| `perm [preset]` | Select read-only, or workspace-write if enabled locally |
| `compact` | Request Codex context compaction |
| `art` | Retrieve eligible generated files |
| `recap` | Show the most recent finished turn |
| `remote / mute` | Resume or mute automatic notifications across all projects. This setting survives restarts. |
| `status / stop` | Inspect or interrupt bridge-managed work |
| `restart / help` | Reconnect the bridge or show commands |

Send an image or a file first and add instructions within five minutes. WeCom attachments are stored locally and passed as file paths. Codex must have access to those paths. Supported file types include HTML, Markdown, PDF, DOCX, XLSX, PPTX, PNG and SVG.

## Working with Codex

- The bridge starts a local Codex app server against your signed-in profile. Saved work appears through thread APIs. While Desktop owns a conversation, ordinary messages enter its native queue and use its permissions. Approve those actions in Desktop. Live steering, stopping, approvals and question cards apply to bridge-managed turns. Every five seconds, the listener checks all projects for updated threads, including archived threads. It automatically forwards new final answers to the paired user. It skips progress messages, internal subagent turns and replies completed before startup or pairing. History covers up to 1,000 non-archived sessions. Workspace names come from folders.
- Both creation commands start background threads. They do not focus the UI. DSH presets are emulated with prompt instructions. Goals and compaction depend on Codex support. Current choices for permission and style reset on service restart.
- Approval cards for command execution and file changes expire after five minutes and default to decline. No unrestricted permission option is offered. A read-only workspace is not a confidentiality boundary.
- You may need a new Codex session to see the `wecom_remote_status` tool.

## Optional heartbeat inbox

Ordinary messages use the selected conversation without a heartbeat. To opt into the separate `hb` inbox, set `WECOM_HEARTBEAT_THREAD_ID` to the same thread UUID for the listener and its MCP process, then restart them. This does not create a scheduled task.

## Local data

The current Windows account protects the saved credential using DPAPI. The folder %LOCALAPPDATA%\CodexWeCom contains pairing state, inbound files, pending replies, and routing data. These can contain private information. Resetting the pairing archives previous state locally. Disabling retains local history and archives. Treat this PC and the paired WeCom account as trusted. Only use a dedicated bot. Do not share your code or secret.

## Changing bots

Before pairing, run `update-secret.cmd` to enter a matching Bot ID and Secret or scan a QR code with WeCom to create a new bot. The QR code expires after five minutes. Creating a bot replaces the active bot configuration and keeps your project and workspace permissions. Send the pairing code only to the newly connected bot.
