---
name: wecom-remote
description: Configure or troubleshoot the automatic Windows WeCom Remote listener and use its Chinese and English commands for persistent Antigravity conversations.
---

Use `wecom_remote_status` to check whether the Windows watcher is configured and paired. Never display the bot secret or pairing code in chat or read the private DPAPI store. The plugin root is two levels above this file.

For first setup, direct the user to `start.cmd` in the plugin root while Antigravity is running. It saves the bot secret using current-user DPAPI, registers a Windows Startup shortcut, and starts a single watcher under `%LOCALAPPDATA%\AntigravityWeCom`. A previously paired account can list and message Antigravity conversations.

For subsequent launches, the watcher checks for Antigravity Desktop and launches `service.mjs` using `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN`, and `ANTIGRAVITY_AGENTAPI_EXE` (from settings or environment). Never start a second bot listener. Use `check.cmd` for a handshake without credentials, `status.cmd` to show the current state locally, `pair.cmd` to renew a pending code, and `disable.cmd` to unregister startup and clear the active encrypted secret. Keep codes in the local terminal.

Cancelling an active turn and context compaction (`/compact`) must be done in Antigravity Desktop.
