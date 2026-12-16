---
name: wecom-remote
description: Configure or troubleshoot the automatic Windows WeCom Remote listener and use its Chinese and English commands for persistent Codex threads.
---

Use wecom_remote_status to check whether the Windows watcher is configured and paired. Never display the bot secret or pairing code in chat or read the private DPAPI store. The plugin root is two levels above this file.

For first setup, direct the user to start.cmd in the plugin root. On an explicit setup request, open it interactively with Windows. It saves the bot secret using current-user DPAPI, registers a Windows Startup shortcut, and starts a single watcher. A previously paired account can access saved Codex threads. Explain this scope and the optional workspace-write setting.

For subsequent launches, Codex Desktop starts the connection automatically through the watcher. Never start a second bot listener. Use check.cmd for a handshake without credentials, status.cmd to show the current state locally, pair.cmd to renew a pending code, and disable.cmd to unregister startup and clear the active encrypted secret. Keep codes in the local terminal.

Use README.md for command details. The plugin manages its own Codex app server. It cannot answer approval requests in an independent Desktop process or reliably steer that process. Use finished threads for handoff.
