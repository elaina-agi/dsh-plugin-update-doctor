<div align="center">

<img src="../icon.svg" width="108" height="108" alt="Plugin Update Doctor shield and wrench logo">

# Plugin Update Doctor for DSH

[简体中文](<../README.md>) · **English**

**Update the plugins the official marketplace cannot update, without leaving DSH.**

WSL-style plugins that reshape Host base rows have no update entry in the official panel: their source is a local archive, and the official path accepts only a registry spec under the plugin's own name or a pinned Git commit. This panel installs the **unmodified published archive** over the running copy — installation is still performed by the **official DSH plugin manager**, verified per file afterwards. Ordinary npm plugins keep going through the official path, with a central check, batch selection and per-phase timings on top.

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

- **Windows x64 only.** The declared DSH compatibility range is `>=0.2.2-rc.3 <0.4.0`. The Node.js runtime used by DSH must be version 24 or later.
- The optional file-use check needs .NET Framework 4.x and permission to run its helper. If the check is unavailable, that does not rule out file locks.
- The panel follows the DSH language setting. Choose **Settings → General → Language → English** to use the English interface. The same package also supports Simplified Chinese.

## Use the updater

1. **Check for releases.** Click **Check all updates**. The list distinguishes a newer release from an update you can actually select. Nothing is selected automatically.
2. **Select and confirm.** Choose up to 20 eligible plugins and click **Update selected**. To update the updater itself, select it on its own. For a regular batch, leave **Wait for current tasks to finish naturally (Default)** selected and click **Confirm and wait for idle**. If you explicitly choose to stop running Agent tasks, queued inputs may be cleared, but completed work is not undone.
3. **Roll back or explicitly update an incompatible release.** After a successful update, eligible rows offer **Roll back to previous version** (restoring only the package version, not plugin settings or data). If only an incompatible newer release exists, it stays excluded from batches, and a single-plugin **Risk update** entry lets you explicitly check the risk acknowledgement in a dedicated dialog to grant an exact-version exemption through the official manager (automatically revoked if the install fails without leaving the target installed).
4. **Review each result.** The installed version, Host activation, and web components are checked separately. A failure or required restart stops later items in the batch. DSH does not restart automatically. If a result is unknown, check the installed state before trying again.
5. **Expand a row when it feels slow.** Each expanded result shows how long the updater's own pre-install checks, the Host's remove/install/reload, and the post-install verification took. Version scanning fetches public registry metadata directly and defers archive verification to the parallel prepare phase; the Host and pnpm usually dominate, and the updater does not skip checks to look faster.

## Supported updates

| Installation | What to expect |
| --- | --- |
| **Public npm plugins** | The updater checks the old and new archives, then asks the official manager to install the exact target version while keeping the npm source. The manager downloads the package again. This is not an atomic replacement, and rollback is not guaranteed. |
| **Plugins blocked from online replacement** | When offered, **Check manual update** provides verified official Desktop CLI instructions instead of installing automatically. |
| **Plugins with dependencies (such as Union Search)** | Same lane as any npm plugin: the official manager installs the npm spec and the package manager resolves dependencies. Dependencies are no longer re-packed into a local archive. |
| **Plugins that reshape Host base rows (such as WSL)** | The unmodified published archive is installed over the running copy, without deselecting it first — a deselect restores the suppressed base services, which is exactly the duplicate-registration race. Public npm upgrades and rollbacks prefer keeping the npm source, with verified local archive fallback only when needed; version, bytes and expected Host rows are verified afterwards. |
| **The updater itself** | Eligible npm installations and supported installations pinned to a full GitHub commit use a separate confirmation. Local file and linked installations cannot self-update. |
| **Private sources, local configuration bundles, and protected plugins** | These are not included in regular public npm batches. A local MCP bundle can appear in the installed list without having an online version to check. |

Before an install the updater checks four things only: the source is public, the package name/version/bytes match, the archive unpacks safely, and the patch parses without touching the recovery control plane. It no longer reviews what a given upstream version looks like: which base rows are suppressed, how many rows exist, `bin`, dependencies and peer ranges are data. Limits the Host owns — install-script approval, read-only management packages — are not overridden. The updater never forcibly unlocks files, terminates processes, or grants automatic/batch version exemptions (single-plugin incompatible updates require explicit per-version risk confirmation in the panel).

## Troubleshooting

- **A newer version is listed but cannot be selected.** Expand **Details** on that row. The install source, DSH compatibility, or archive check may rule it out. Archive checks for regular npm plugins need access to `registry.npmjs.org` even when version discovery uses a supported mirror.
- **The result says Updated but a web component did not load.** Refresh the whole page and check again. This does not reinstall the plugin. If the issue persists, include the plugin name and the error shown under **Web plugin components**.
- **The same update behaves differently on two PCs.** Compare the updater version, target plugin versions, and install sources. Click **Copy error report** on the failed row or **Copy diagnostics report** in the toolbar. Review the report for sensitive paths or credentials before attaching it to an [issue](<https://github.com/elaina-agi/dsh-plugin-update-doctor/issues>).
- **Checks or downloads feel slow. Is a proxy missing?** **Diagnostics and history** contains **Local proxy (this updater only)**: a loopback `http://` proxy such as `http://127.0.0.1:7890`, with a **Test connectivity** button that runs a direct and a proxied request. It never changes the Host manager's or pnpm's networking, so it cannot speed up installation or reload.

See [verification and release notes](<VERIFICATION.md>) for test coverage and [publication and privacy notes](<PUBLICATION.md>) for release details (in Chinese).
