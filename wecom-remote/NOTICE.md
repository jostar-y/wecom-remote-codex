# Source notices

DSH Remote WeCom is distributed under the [MIT License](LICENSE), copyright 2026 Luke.

## Included source

- `lib/core/` (session engine, commands, cards, WeCom transport, configuration, directory aliases and artifact filtering) was adapted from [pi-remote-wecom](https://github.com/lukeinx/pi-remote-wecom) `0.3.17` (npm `pi-remote-wecom@0.3.17`), also copyright 2026 Luke under MIT. Its own included-source notices (pi-remote, pi-tab-title) apply to the parts carried over; the tab-title module itself is not included here.


## Codex adaptation

This Windows port adapts [dsh-remote-wecom v0.1.7](https://github.com/lukeinx/dsh-remote-wecom/tree/02bb23960e8c0f1b3cb5b45edb08cee6d9762f95) by Luke under the MIT license. Changes include the Codex app-server adapter, Windows startup and storage, pairing UI, status service, and Windows path handling. DeepSeek Harness is not required.

## Bundled dependencies

- [WeCom AI Bot SDK](https://github.com/WecomTeam/aibot-node-sdk) 1.0.7, MIT, distributed in lib/sdk.cjs.
- [node-qrcode](https://github.com/soldair/node-qrcode) 1.5.4, MIT, distributed in lib/qr.cjs.
- [ws](https://github.com/websockets/ws) 8.23.2, MIT, bundled and also supplied under vendor/ws for diagnostics and tests.

See lib/THIRD-PARTY.txt and vendor/ws/LICENSE for dependency notices. The repository root contains the locked build inputs.
