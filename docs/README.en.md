<div align="center">

<img src="../icon.svg" width="108" height="108" alt="Plugin Update Doctor shield and wrench logo">

# Plugin Update Doctor for DSH

[简体中文](<../README.md>) · **English**

**Update the plugins the official marketplace cannot update, without leaving DSH.**

WSL environment and dependency-isolated plugins have no update entry in the official panel: their source is a local archive, and the official path accepts only a registry spec under the plugin's own name or a pinned Git commit. This panel updates them by dependency structure — installation is still performed by the **official DSH plugin manager**, verified per file afterwards. Ordinary npm plugins keep going through the official path, with a central check, batch selection and per-phase timings on top.

[![npm version](https://img.shields.io/npm/v/dsh-plugin-update-doctor?label=npm&color=276A73&logo=npm)](https://www.npmjs.com/package/dsh-plugin-update-doctor)
[![Windows x64](https://img.shields.io/badge/Windows-x64-345784)](#requirements)
[![MIT license](https://img.shields.io/badge/License-MIT-5B6474)](<../LICENSE>)

[Install](#install) · [Use the updater](#use-the-updater) · [Supported updates](#supported-updates) · [Troubleshooting](#troubleshooting)

</div>

An independent third-party plugin that uses the official DSH plugin manager. Checking for updates does not install anything. Updates start only after you review and confirm them.

## Install

In DSH, choose **Plugins → Add plugin** and enter:

```text
dsh-plugin-update-doctor
```

Click **Install**. Then open **Plugin online updates** in the sidebar; enable the bundle in the plugin manager if needed. Do not run `npm install` inside your DSH profile to install this plugin.

### Requirements

- **Windows x64 only.** The declared DSH compatibility range is `>=0.2.2-rc.3 <0.3.0`. The Node.js runtime used by DSH must be version 24 or later.
- The optional file-use check needs .NET Framework 4.x and permission to run its helper. If the check is unavailable, that does not rule out file locks.
- The panel follows the DSH language setting. Choose **Settings → General → Language → English** to use the English interface. The same package also supports Simplified Chinese.

## Use the updater

1. **Check for releases.** Click **Check all updates**. The list distinguishes a newer release from an update you can actually select. Nothing is selected automatically.
2. **Select and confirm.** Choose up to 20 eligible plugins and click **Update selected**. To update the updater itself, select it on its own. For a regular batch, leave **Wait for current tasks to finish naturally (Default)** selected and click **Confirm and wait for idle**. If you explicitly choose to stop running Agent tasks, queued inputs may be cleared, but completed work is not undone.
3. **Review each result.** The installed version, Host activation, and web components are checked separately. A failure or required restart stops later items in the batch. DSH does not restart automatically. If a result is unknown, check the installed state before trying again.
4. **Expand a row when it feels slow.** Each expanded result shows how long the updater's own pre-install checks, the Host's remove/install/reload, and the post-install verification took. The Host and pnpm usually dominate; the updater does not skip checks to look faster.

## Supported updates

| Installation | What to expect |
| --- | --- |
| **Public npm plugins** | The updater checks the old and new archives, then asks the official manager to install the exact target version while keeping the npm source. The manager downloads the package again. This is not an atomic replacement, and rollback is not guaranteed. |
| **Plugins blocked from online replacement** | **Update after restarting DSH**, when offered, schedules installation for the next full Desktop start within 24 hours. Quit from the system tray, then reopen; no command is needed. Other cases may offer **Check manual update**, which gives official Desktop CLI instructions instead. |
| **Isolated-dependency plugins (such as Union Search)** | Confirm eligible updates in the same panel. The updater selects this route by dependency structure, not by name or a version allowlist. Package-owned JS commands, exports, file layouts and pure-JS dependencies may change. The installed source becomes a verified local archive. If the Host requires a restart, the new process verifies the result and attempts rollback on a confirmed failure. |
| **WSL** | Eligible updates use a separate path and may leave the plugin installed from a local archive. Existing WSL sessions may still use the previous version. |
| **The updater itself** | Eligible npm installations and supported installations pinned to a full GitHub commit use a separate confirmation. Local file and linked installations cannot self-update. |
| **Private sources, local configuration bundles, and protected plugins** | These are not included in regular public npm batches. A local MCP bundle can appear in the installed list without having an online version to check. |

When a previous full Desktop exit is verified, the next eligible online update automatically drops obsolete runtime files. A restart specifically for the update is only needed at the retention limit if that evidence is unavailable, or if the Host separately requires one. After a verified update, the updater keeps one verified rollback archive for the isolated plugin and automatically prunes superseded archives it can prove are no longer used. Dependency isolation does not fix the Host's general hot-reload limitations. Restoration is offered only when the recorded result and current installation can be verified and the old archive is available. The updater does not grant script approvals or compatibility exemptions, forcibly unlock files, or terminate external processes.

## Troubleshooting

- **A newer version is listed but cannot be selected.** Expand **Details** on that row. The install source, DSH compatibility, or archive check may rule it out. Archive checks for regular npm plugins need access to `registry.npmjs.org` even when version discovery uses a supported mirror.
- **The result says Updated but a web component did not load.** Refresh the whole page and check again. This does not reinstall the plugin. If the issue persists, include the plugin name and the error shown under **Web plugin components**.
- **The same update behaves differently on two PCs.** Compare the updater version, target plugin versions, and install sources. Click **Copy error report** on the failed row or **Copy diagnostics report** in the toolbar. Review the report for sensitive paths or credentials before attaching it to an [issue](<https://github.com/elaina-agi/dsh-plugin-update-doctor/issues>).
- **Checks or downloads feel slow. Is a proxy missing?** **Diagnostics and history** contains **Local proxy (this updater only)**: a loopback `http://` proxy such as `http://127.0.0.1:7890`, with a **Test connectivity** button that runs a direct and a proxied request. It never changes the Host manager's or pnpm's networking, so it cannot speed up installation or reload.

See [verification and release notes](<VERIFICATION.md>) for test coverage and [publication and privacy notes](<PUBLICATION.md>) for release details (in Chinese).
