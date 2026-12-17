# WeCom Remote for Codex

Use a private WeCom chat to select a saved Codex thread, send a task, follow progress, and receive the result on your phone. The plugin runs on Windows and uses a dedicated WeCom intelligent bot in long-connection mode.

**Preview release 0.2.7** · Windows · Node.js 22.19+ · Codex Desktop and CLI

**Automatic notifications** — Once paired, the listener forwards new final replies from all top-level conversations across your account, including archived threads, to the paired WeCom user. Send `mute` to pause or `remote` to resume. This preference survives restarts.

## Install

Clone or extract the full repository into a permanent folder. With Codex Desktop open and the CLI signed in, run these commands in PowerShell from the repository root.

```powershell
codex plugin marketplace add .
codex plugin add wecom-remote@wecom-local
.\wecom-remote\start.cmd
```

Runtime dependencies are bundled. Enter your own Bot ID and Secret at the local prompts. Send the six-digit code to the bot in a **private chat** within ten minutes. The code appears after WeCom accepts the connection. After setup, a Windows Startup shortcut runs a watcher that starts the listener with Codex Desktop.

**Access scope** — The paired account can list saved conversations across projects and receive files. Your default folder is a starting location. Leave workspace writes disabled unless you intend to allow them. The active credential is encrypted with Windows DPAPI. Pairing data, attachments and pending replies are stored under `%LOCALAPPDATA%\CodexWeCom`. Keep that folder private.

## Try it in WeCom

| Send | Result |
|---|---|
| `help` | View the command menu |
| `ls` | Select a saved thread |
| `n` | Start a new thread |
| `status` | Check the current task |
| `recap` | Read the last completed exchange |

See the [Windows setup guide](wecom-remote/README.md#one-time-setup) for local controls and the [full command guide](wecom-remote/README.md#phone-commands) for file transfers, goals, approvals, and model selection.

## Switching between Desktop and WeCom

Leave the conversation open in Desktop. When Desktop owns the thread, WeCom adds ordinary messages to the same thread using Codex's native queue. **Desktop permissions apply to queued messages**, even if workspace writes are disabled in the bridge. Handle approvals in Desktop. Send `queue status` to check how many messages are waiting. A queue receipt confirms submission, not completion.

This requires a Codex app server with `thread/queue/add` support. For threads opened by WeCom, the bridge checks for idle workers about one second after the last turn. It releases them when there is no pending work or active goal. Use the normal Desktop launcher.

## Stop or uninstall

Run `wecom-remote\disable.cmd` before removing the plugin. It unregisters automatic startup and removes the active encrypted secret. It retains local history and archives. Then run `codex plugin remove wecom-remote@wecom-local`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for build instructions, offline tests and bug reports.
