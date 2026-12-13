<div align="center">

<img src="../icon.svg" width="108" height="108" alt="Plugin Update Doctor shield and wrench logo">

# Plugin Update Doctor for DSH

[简体中文](<../README.md>) · **English**

**Check all installed plugins, batch-update eligible releases, roll back safely, and explicitly risk-update incompatible versions inside DSH.**

An independent third-party DSH plugin that delegates all installations and removals to the **official DSH plugin manager**. Scan public registries in one pass, update eligible plugins in batches, roll back to the previous version after an upgrade, or explicitly risk-update a single incompatible release. For structural plugins that reshape Host base rows (such as WSL), the panel installs the **unmodified published archive** over the running copy without uninstalling first, avoiding the duplicate-registration race.

[![npm version](https://img.shields.io/npm/v/dsh-plugin-update-doctor?label=npm&color=276A73&logo=npm)](https://www.npmjs.com/package/dsh-plugin-update-doctor)
[![Windows x64](https://img.shields.io/badge/Windows-x64-345784)](#requirements)
[![MIT license](https://img.shields.io/badge/License-MIT-5B6474)](<../LICENSE>)

[Install](#install) · [Use the updater](#use-the-updater) · [Supported updates](#supported-updates) · [Troubleshooting](#troubleshooting)

</div>

Checking for updates does not modify any plugin. Actual updates, rollbacks, and single-version exemptions require explicit confirmation in the panel.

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

1. **Fast update scan.** Click **Check all updates**. For recognized public registries, the updater fetches package metadata directly in parallel. Newer releases and batch eligibility are shown separately; nothing is selected automatically.
2. **Batch update.** Select up to 20 eligible plugins and click **Update selected** (select the updater on its own to self-update). Archive downloads and safety checks run in parallel during preparation. By default, the updater waits for running Agent tasks to finish naturally; if you explicitly choose to stop tasks, queued inputs may be cleared, while completed work is not undone.
3. **Roll back to the previous version.** After a successful upgrade, eligible rows offer **Roll back to previous version**. Rollback restores only the package version and does not undo plugin settings, state, or data.
4. **Single-plugin risk update for incompatible releases.** If only an incompatible newer release exists, it stays excluded from batches. A dedicated **Risk update** entry lets you explicitly check the risk acknowledgement to grant an exact-version exemption through the official manager; if installation fails without leaving the target installed, the newly added exemption is automatically revoked.
5. **Review verification and timings.** Installed version, Host activation, and web component sync are verified separately. A failure or required restart stops later items in the batch, and DSH never restarts automatically. Expand any row to inspect pre-install verification, Host remove/install/reload, and post-install verification timings.

## Supported updates

| Installation | What to expect |
| --- | --- |
| **Public npm plugins** | Scans public registries for compatible releases, verifies old and new archives during preparation, and asks the official manager to install the exact target while keeping the npm source. The manager downloads the package again; this is not an atomic replacement, and rollback is not guaranteed. Supports one-click rollback to the previous version. |
| **Plugins with dependencies (such as Union Search)** | Same official lane as any npm plugin: the official manager installs the npm spec and the package manager resolves dependencies. Dependencies are no longer re-packed into a local archive. |
| **Structural plugins that reshape Host base rows (such as WSL)** | Installs the **unmodified published archive** over the running copy without deselecting it first — deselecting restores suppressed base services and triggers the duplicate-registration race. Public npm upgrades and rollbacks prefer keeping the npm source, falling back to the verified previous local archive only when needed. |
| **Incompatible releases (general)** | Respects existing official profile version exemptions. Unexempted incompatible releases never enter batch updates and can only be installed individually after explicit per-version risk confirmation in the panel. |
| **Plugins blocked from online replacement** | When offered, **Check manual update** provides verified official Desktop CLI instructions instead of installing automatically. |
| **The updater itself** | Eligible npm installations and supported installations pinned to a full GitHub commit use a separate confirmation. Local file and linked installations cannot self-update. |
| **Private sources, local configuration bundles, and protected plugins** | Excluded from regular public npm batches. A local MCP bundle can appear in the installed list without having an online version to check. |

Before an install the updater checks four things only: the source is public, the package name/version/bytes match, the archive unpacks safely, and the patch parses without touching the recovery control plane. It no longer reviews what a given upstream version looks like: which base rows are suppressed, how many rows exist, `bin`, dependencies, and peer ranges are recorded as data. Limits the Host owns — install-script approval and read-only management packages — are not overridden. The updater never forcibly unlocks files, terminates processes, or grants automatic/batch version exemptions.

## Troubleshooting

- **A newer version is listed but cannot be selected for batch update.** Expand **Details** on that row. Common reasons include DSH version incompatibility (use the row's single-plugin **Risk update** entry instead), a legacy derived generation left by an older updater version (reinstall the official npm package once via the plugin manager), or archive verification requiring access to `registry.npmjs.org` even when version discovery uses a supported mirror.
- **The result says Updated but a web component did not load.** Refresh the whole page and check again. This does not reinstall the plugin. If the issue persists, include the plugin name and the error shown under **Web plugin components**.
- **Checks or downloads feel slow. Is a proxy missing?** **Diagnostics and history** contains **Local proxy (this updater only)**: a loopback `http://` proxy such as `http://127.0.0.1:7890`, with a **Test connectivity** button that runs a direct and a proxied request. It only affects this updater's metadata and archive downloads and never changes the Host manager's or pnpm's networking.
- **The same update behaves differently on two PCs.** Compare the updater version, target plugin versions, and install sources. Click **Copy error report** on the failed row or **Copy diagnostics report** in the toolbar. Review the report for sensitive paths or credentials before attaching it to an [issue](<https://github.com/elaina-agi/dsh-plugin-update-doctor/issues>).

See [verification and release notes](<VERIFICATION.md>) for test coverage and [publication and privacy notes](<PUBLICATION.md>) for release details (in Chinese).
