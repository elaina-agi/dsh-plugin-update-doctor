/* DSH browser bundle: explicit scan, default-unchecked batch selection and user-confirmed online updates. */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-update-doctor',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;
    const NS = 'pluginUpdateDoctor';
    const PANEL_ID = 'plugin-update-doctor';
    const API = '/api/plugin-update-doctor';
    const EN = {
      acknowledge: 'I reviewed the selected plugin versions and the profile-wide impact.',
      acknowledgeGithubSelf: 'I reviewed the fixed repository and full target commit. I understand the main-branch, dependency-source and recovery risks, that the old task gate ends at unload, and missing final evidence remains unknown.',
      acknowledgeMigration: 'I reviewed the same version, the archive-to-npm source change, and the possible temporary unload or archive recovery.',
      acknowledgeMirror: 'I explicitly accept this public-mirror source, possible Host fallback/refetch, and installation/recovery risks. This does not confirm an undisclosed transport plan.',
      acknowledgePublicFallback: 'I accept this displayed public fallback plan, mirror/refetch and recovery risks without changing my source settings.',
      acknowledgeRestore: 'I reviewed the recorded recovery version and understand the profile-wide impact.',
      acknowledgeSelf: 'I reviewed the version and understand that the old task gate ends at unload, and missing final evidence remains unknown.',
      acknowledgeUnionGeneration: 'I accept the derived local generation source, temporary plugin unload, and separately verified recovery risk.',
      actions: 'Details',
      activationHelp: 'An activation failure is not proof of a Windows file lock. Read the retained first failure and recovery results.',
      activeHelp: 'Host active state does not verify the target plugin’s full functionality or browser synchronization.',
      activeTasks: 'Current running Agent tasks',
      application: 'Application',
      archiveSourceIdentity: 'Local archive · verified npm provenance',
      availableCount: 'Available',
      batchApplied: 'All selected items completed.',
      batchCancelled: 'Batch cancelled.',
      batchFailed: 'The batch did not complete. See the failed item below; later items may have been skipped.',
      batchLimit: 'Up to 20 targets can be confirmed in one batch. More updates can be selected after the current batch finishes.',
      batchPreflightFailed: 'Pre-update checks did not pass. Installation did not start.',
      batchRestart: 'One or more items require restarting DSH. Recheck the installed state after restarting.',
      batchResults: 'Per-plugin results',
      cancel: 'Cancel',
      cancelWait: 'Cancel waiting batch',
      cancelWaitHelp: 'Only a batch that has not started updating can be cancelled here. Completed updates cannot be undone by this action.',
      cancelledWait: 'Cancellation requested. Rechecking the actual Host state…',
      candidateUnconfirmed: 'Published version found; the update candidate remains unconfirmed',
      checkProgress: 'Check progress again',
      'class.activation-failed': 'Installed, but Host activation failed',
      'class.active': 'Host rows active',
      'class.file-sharing-conflict': 'File sharing conflict observed',
      'class.incompatible-version': 'Version incompatible',
      'class.operation-failed': 'Management operation failed',
      'class.package-missing': 'Package unavailable',
      'class.permission-failed': 'Permission or file-use failure',
      'class.possible-file-conflict': 'Possible file sharing conflict',
      'class.restart-required': 'Host restart required',
      'class.runtime-inactive': 'Some Host rows are inactive',
      'class.unknown': 'Insufficient evidence',
      clearSelection: 'Clear selection',
      clientSync: 'Web plugin components',
      clientSyncFailed: 'Some plugin components did not load in this page',
      clientSyncHelp: 'This page status is separate from package installation and Host activation. It does not verify plugin functionality, other pages, or migration of existing WSL sessions.',
      clientSyncIdle: 'No current page synchronization failure reported',
      clientSyncRefreshFirst: 'A script loaded without registering its component. Refresh this page first; refreshing does not reinstall the plugin.',
      clientSyncRetry: 'Retry this page synchronization',
      clientSyncRetryHelp: 'This is separate from installation and Host activation. Retry below or refresh this page when convenient; neither action reinstalls the plugin.',
      clientSyncUnknown: 'Current page synchronization is unknown',
      clientSyncing: 'Synchronizing this page…',
      closeDetails: 'Close details',
      compatibleVersionShown: 'Compatible update candidate',
      confirm: 'Confirm and queue updates',
      confirmImpact: 'Review every plugin and version below. Changes affect all sessions in this profile. Choose how current Agent tasks are handled; waiting is the default.',
      confirmMigrationImpact: 'Reinstall this same plugin version from npm, not an upgrade. The change affects all sessions in this profile and may temporarily unload the plugin.',
      confirmMigrationStop: 'Confirm task stopping and migrate',
      confirmMigrationTitle: 'Confirm migration from archive to npm',
      confirmMigrationWait: 'Confirm migration and wait for idle',
      confirmRestoreImpact: 'Restore only the previous package from this failed operation. This affects the whole profile; waiting for current Agent tasks is the default.',
      confirmRestoreStop: 'Confirm stopping tasks and recover',
      confirmRestoreTitle: 'Confirm recorded previous-version recovery',
      confirmRestoreWait: 'Confirm recovery and wait for idle',
      confirmSafety: 'DSH is not automatically closed or restarted. Task stopping needs separate consent. Host activation, current page synchronization and existing WSL session generations are separate observations.',
      confirmSelfImpact: 'Update this updater only. Installation and rollback are handed to the independent official Host manager, not the normal batch worker.',
      confirmSelfTitle: 'Confirm updater self-update',
      confirmStop: 'Confirm stopping tasks and update',
      confirmTitle: 'Confirm selected online updates',
      confirmWait: 'Confirm and wait for idle',
      conflictHelp: 'Review file-use evidence. This panel does not close processes or force-release handles.',
      continuing: 'Leaving this panel does not cancel a confirmed Host batch. Reopen the panel or refresh state to recover progress.',
      copied: 'Copied',
      copy: 'Copy sanitized JSON',
      copyFailed: 'Clipboard access failed. Select and copy the visible JSON instead.',
      copyReport: 'Copy error report',
      copyReportAll: 'Copy diagnostics report',
      currentVersion: 'Current version',
      dependencyClosureHint: 'Downloads {packages} dependency package(s) ({size}) from public npm, verifies each archive, and embeds them in the new generation.',
      dependencyClosurePlanned: 'This update must first download {packages} dependency package(s) from public npm, then prepare the generation.',
      oldGenerationsCompacted: 'The previous DSH processes have exited. This update will leave out obsolete runtime files.',
      detail: 'Sanitized source details',
      detailDoctorHelp: 'This section is provided by the community updater, not the Host’s built-in Versions list. It can inspect Doctor-managed archive installations without pretending they are npm sources.',
      detailDoctorManual: 'Open Plugin online updates from the left sidebar to review and confirm; this section cannot install or migrate a plugin.',
      detailDoctorOpen: 'Handle in Plugin online updates',
      detailDoctorProbe: 'Check updater records and versions',
      detailDoctorReadOnly: 'Checking is read-only. Updating or source migration is reviewed and confirmed separately in Plugin online updates.',
      detailDoctorTitle: 'Plugin online updates · independent check',
      detailDoctorUnmanaged: 'No matching Doctor-managed archive record was verified. Use the official manager to inspect this installation source.',
      detailTruncated: 'The detail preview is truncated; Copy sanitized JSON keeps the complete received result.',
      diagnose: 'Recheck diagnosis',
      diagnosis: 'Details / failure details',
      diagnosticNote: 'Troubleshooting evidence only; sanitized and never uploaded.',
      diagnostics: 'Diagnostics and history',
      empty: 'No installed profile plugins were returned.',
      expired: 'This confirmation expired. Cancel and check the current state again.',
      expires: 'Confirmation expires',
      externalBusy: 'Another plugin-manager operation is running. Wait for it to settle before starting a new batch.',
      feedbackLink: 'Report it with the diagnostics JSON',
      feedbackNote: 'Hit a plugin this panel cannot update safely, or a result you cannot explain?',
      files: 'Sampled files',
      finished: 'Finished',
      finishedDetail: 'Check each row, including skipped or restart-required targets. A successful package install is not sufficient evidence of successful Host activation.',
      from: 'From',
      fromCommit: 'Previous-version commit',
      githubConfirmSafety: 'This target is main HEAD, not a signed GitHub release. The full commit shown above is pinned, but the Host downloads it again. Dependencies follow your current Host registry settings; this is not an atomic replacement. Installation and recovery can both fail, so keep the official manager available.',
      githubHead: 'GitHub main HEAD · not a release',
      githubHeadHelp: 'The version is read from the main branch. Confirmation pins the full commit below; same-version commits and arbitrary repositories are not offered.',
      githubRepository: 'Fixed GitHub repository',
      highImpact: 'High-impact plugin: replacement may temporarily stop shared execution or file services. This is a warning, not proof that live replacement has been verified.',
      history: 'Recent update evidence',
      historyTruncated: 'Older or oversized diagnostic text was trimmed to the history budget; installation identities and recovery targets are retained separately.',
      'host.active': 'Expected Host rows active',
      'host.disabled': 'Host disabled by selection',
      'host.inactive': 'Host rows inactive',
      'host.unknown': 'Host activation unknown',
      hostDependenciesBadge: '⚠ Host-package dependency',
      hostDependenciesWarning: 'This package declares Host packages as ordinary dependencies ({list}); the package manager may place them at the profile root and the Host may disable the matching core row. The update is still attempted.',
      hostState: 'Current Host state',
      hostVerification: 'Host activation',
      'info.public-fallback-may-use-mirror': 'The configured public fallback plan can use the fixed mirror; additional acknowledgement is required.',
      'info.public-mirror-may-lag': 'The public mirror may lag behind official npm; this version result applies to the mirror only.',
      'info.reviewed-sidebar-client-removal': 'Historic notice from the removed fixed Better Sidebar version pair.',
      'install.applying': 'Applying Host composition',
      'install.cancelling': 'Installer cancellation requested',
      'install.installing': 'Package installer running',
      installProgress: 'Installation progress',
      installed: 'Installed plugins',
      installedVersionShown: 'Installed version',
      intro: 'Check for compatible plugin updates and review the results. Install eligible updates online or schedule them for the next DSH start when available.',
      itemRawDetail: 'Sanitized details for this plugin',
      lastChecked: 'Last version check',
      latestVersion: 'Checked version',
      limitations: 'Limits and safety boundaries',
      loading: 'Reading current state…',
      lockChecked: 'Read-only sample checked',
      lockIntro: 'A bounded read-only file sample and Windows process-use check. Related file users are not automatically proven to cause a lock.',
      lockUnknown: 'File-use evidence is incomplete or unsupported. This does not mean there are no locks.',
      locks: 'Check file use',
      logBound: 'Only a bounded tail is displayed; review the retained management result for the outcome.',
      logDetails: 'Recent bounded installer output',
      manualArchiveHashes: 'Archive SHA-256 (checked)',
      manualCheck: 'Check manual update',
      manualChecking: 'Checking both packages…',
      manualCopyInstall: 'Copy install command',
      manualCopyRollback: 'Copy rollback command',
      manualInstall: 'On the DSH computer, use a separate PowerShell window after DSH has fully exited. Do not uninstall the old plugin first.',
      manualQuit: 'Finish your work and quit DeepSeek Harness completely from the Windows system tray. Closing the window or refreshing the page is not enough.',
      manualReadOnly: 'Nothing was installed or scheduled. The package archives were checked; the new version has not been tested in this profile.',
      manualRestore: 'Rollback command (only if needed)',
      manualRollback: 'If the new plugin does not work, fully quit DSH again before using this separate rollback command. This restores the package, not settings or data the new version already changed.',
      manualSave: 'Save these steps before quitting. Recheck if the installed version or source changes. If a local rollback archive is listed, keep it in place.',
      manualSourceChange: 'This switches from a verified local archive to npm. Rollback uses the original local archive.',
      manualSteps: 'Manual update steps',
      manualStop: 'If installation fails or requests build-script approval, stop and check the output. Do not delete the lockfile, grant an exemption, or switch sources to force it.',
      manualTarget: 'Install command',
      manualVerify: 'If the command succeeds, reopen DSH. In Plugins, confirm the exact target version and previous enabled state; try the plugin before treating the update as complete.',
      restartUpdateAction: 'Update after restarting DSH',
      restartUpdateTitle: 'Schedule update for the next DSH start',
      restartUpdateConfirm: 'Schedule update',
      restartUpdateReviewing: 'Checking the new version and rollback…',
      restartUpdateScheduling: 'Scheduling the update…',
      restartUpdateCancelling: 'Cancelling the scheduled update…',
      restartUpdateImpact: 'This schedules one update and keeps a verified local rollback archive. Older archives that are no longer in use are cleaned up automatically. DSH will not close or stop tasks for you; no commands are needed.',
      restartUpdateSteps: 'Finish your work, choose Quit from the DeepSeek Harness icon in the Windows system tray, then reopen DSH within 24 hours. Closing a window or browser tab does not count.',
      restartUpdateDeadline: 'Reopen DSH by',
      restartUpdateQueued: 'Scheduled for the next DSH start',
      restartUpdateRunning: 'Waiting until tasks are idle, then applying and verifying the update…',
      restartUpdateApplied: 'New version installed and verified',
      restartUpdateFailed: 'The scheduled update failed',
      restartUpdateCancelled: 'Scheduled update cancelled',
      restartUpdateUnknown: 'The update could not be verified. Check its status before trying again.',
      restartUpdateRolledBack: 'The previous version was restored',
      restartUpdateNeedsRestart: 'Quit DSH completely again and reopen it to finish verifying the update.',
      restartUpdateCancelQueue: 'Cancel scheduled update',
      restartUpdatePollLost: 'Live progress is unavailable. Refresh the panel; the update may still be running.',
      'quick.restart-update-candidate': 'Available after restarting DSH',
      'quick.restart-update-queued': 'Scheduled for the next DSH start',
      'quick.restart-update-running': 'Applying and verifying the update…',
      'reason.union-restart-unavailable': 'An update on restart is not available for this installation.',
      'reason.union-restart-pending': 'Another scheduled update has not finished. Check its status first.',
      'reason.union-restart-not-queued': 'The update is no longer queued. Check its current status.',
      'reason.union-restart-expired': 'The 24-hour scheduling window expired. The update did not start.',
      'reason.union-restart-interrupted': 'DSH closed before the result could be verified. The update will not be sent again automatically.',
      'reason.union-restart-store-busy': 'The scheduled update is changing. Check its status and try again.',
      'reason.union-restart-record-invalid': 'The scheduled update record could not be verified.',
      'reason.union-restart-selection-changed': 'The selected update has changed. Check for updates again.',
      'reason.union-restart-runtime-changed': 'The DSH runtime changed. Check for updates again.',
      'reason.union-restart-current-unverified': 'The current plugin or its running version could not be verified.',
      'reason.union-restart-update-failed': 'The Host could not complete the scheduled update.',
      'reason.union-restart-resume-failed': 'The scheduled update could not resume. Check the diagnostic report before trying again.',
      'reason.update-outcome-unknown': 'An archive update or recovery has no verified final result. Inspect the official manager; do not resend it automatically.',
      'reason.version-not-admitted': 'This version is no longer offered for the selected update. Check for updates again.',
      'reason.restart-handoff-pending': 'Another update still needs verification after restarting DSH.',
      migrateSource: 'Review migration back to npm',
      migratingSource: 'Migrating source',
      migrationHelp: 'Migration is separate from batch updates. It changes the installation source, not the version, and requires independent confirmation.',
      migrationResults: 'Source migration results',
      migrationSafety: 'Only a verified earlier Doctor archive installation can be migrated. The version stays the same; its saved installation source becomes an npm spec so official version checks can resume. Failed installation may require restoring the old archive. Existing settings and tasks still need review.',
      mirrorFallbackConfigured: 'Host fallback observed as configured',
      mirrorFallbackNotConfigured: 'No Host fallback observed at preparation',
      mirrorFallbackUnknown: 'Host fallback configuration was not verified',
      mirrorPlanFallback: 'Fallback source',
      mirrorPlanPrimary: 'Configured first source',
      mirrorPlanResolved: 'pnpm resolved source',
      mirrorPlanUnavailable: 'No complete Host registry plan was provided or bound for this operation. The Host manages fallback and refetch; only the selected source and available observations are shown.',
      mirrorRegistryPlan: 'Prepared Host registry-plan evidence',
      mirrorSafety: 'This operation uses the fixed public npm mirror. Mirror versions can lag. Review the prepared package and canonical npm comparison evidence separately: the Host refetches using its registry plan, which is shown only when provided, not an atomic byte replacement. Installation/recovery may fail. No source configuration is silently changed.',
      noAvailable: 'No plugins can be selected for online batch update.',
      noHistory: 'No retained operation records yet.',
      noProcesses: 'No related process was reported for this sample. Unchecked files or processes may still matter.',
      noResults: 'No per-plugin results have been retained yet.',
      noValue: 'Not available',
      notChecked: 'Not checked',
      notCompatibleCandidate: 'No eligible stable candidate: it may be incompatible, deprecated or not a plugin bundle',
      officialHistory: 'Official-button events retain whitelisted status/error codes only, not the complete exception.',
      onlineUpdate: 'Online update',
      operationRawDetail: 'Sanitized details for this batch',
      outcome: 'Outcome',
      'outcome.applied': 'Applied',
      'outcome.cancelled': 'Cancelled',
      'outcome.failed': 'Failed',
      'outcome.overridden': 'Overridden',
      'outcome.recovery-required': 'Recovery required',
      'outcome.restart-required': 'Host restart required',
      'outcome.unknown': 'Unknown',
      ownHistory: 'This panel retained the sanitized management result.',
      package: 'Plugin',
      'package.failed': 'Package verification failed',
      'package.unknown': 'Package verification unknown',
      'package.verified': 'Package version verified',
      packageVerification: 'Package verification',
      panel: 'Plugin online updates',
      persistence: 'History persistence warning',
      phase: 'Batch phase',
      'phase.finished': 'Finished',
      'phase.handed-off': 'Host handoff',
      'phase.interrupted': 'Interrupted',
      'phase.running': 'Running',
      'phase.unknown': 'Unknown',
      'phase.waiting': 'Waiting',
      phaseHost: 'Host remove/install/reload',
      phaseVerifyAfter: 'Verification after install',
      phaseVerifyBefore: 'Checks before install',
      pid: 'PID',
      pollLimit: 'Automatic progress checks stopped after 15 minutes. The Host batch was not cancelled. Refresh state to continue checking.',
      pollLost: 'Progress could not be read. The batch may still be waiting or running; no success, failure or rollback is inferred.',
      preflightRetryHint: 'The read-only pre-check hit a network error, so this row is not a policy refusal. Click Check all updates to retry.',
      processes: 'Related file users',
      profile: 'Profile',
      progressUnknown: 'Progress is unknown',
      progressUnknownDetail: 'The last observation is retained; check current state rather than assuming the operation is still running.',
      'proxy.code.busy': 'Another plugin operation is running.',
      'proxy.code.network': 'The network request failed.',
      'proxy.code.operation-error': 'The operation failed.',
      'proxy.code.proxy-connect-cancelled': 'The proxy connection was cancelled.',
      'proxy.code.proxy-connect-failed': 'The proxy connection failed.',
      'proxy.code.proxy-connect-refused': 'The proxy refused the CONNECT request.',
      'proxy.code.proxy-connect-timeout': 'The proxy did not answer in time.',
      'proxy.code.proxy-credentials-unsupported': 'A proxy with credentials is not supported.',
      'proxy.code.proxy-host-not-local': 'Only a proxy on this machine is accepted.',
      'proxy.code.proxy-path-unsupported': 'The proxy address must not contain a path.',
      'proxy.code.proxy-port-invalid': 'The proxy port is invalid.',
      'proxy.code.proxy-scheme-unsupported': 'Only a local http:// proxy is supported.',
      'proxy.code.proxy-settings-invalid': 'The proxy setting is invalid.',
      'proxy.code.proxy-settings-write-failed': 'The proxy setting could not be saved.',
      'proxy.code.proxy-tls-failed': 'The secure connection through the proxy failed.',
      'proxy.code.proxy-unavailable': 'Local proxy settings are unavailable in this profile.',
      'proxy.code.proxy-url-invalid': 'The proxy address is not valid.',
      'proxy.code.timeout': 'The request exceeded its deadline.',
      'proxy.code.transport': 'The Host request failed.',
      proxyAddress: 'Proxy address',
      proxyDirect: 'Direct',
      proxyEnable: 'Use this proxy',
      proxyFailed: 'Failed',
      proxyHint: 'Affects only this updater’s own version queries and downloads. The official plugin manager and pnpm keep their own network settings, so a proxy here does not speed up installation itself.',
      proxyLocalOnly: 'Accepts a local http:// proxy only, for example http://127.0.0.1:7890. SOCKS, https proxies, credentials and remote hosts are refused.',
      proxyMs: 'time',
      proxyOk: 'Reached',
      proxySave: 'Save',
      proxySaved: 'Saved. The next version check or download uses this proxy.',
      proxySettingsWarning: 'The saved proxy setting could not be read and stays disabled.',
      proxySkipped: 'Not tested (no proxy configured)',
      proxyTest: 'Test connectivity',
      proxyTestResult: 'Connectivity result',
      proxyTesting: 'Testing…',
      proxyTitle: 'Local proxy (this updater only)',
      proxyViaProxy: 'Through proxy',
      publicFallbackSafety: 'Official npm is the version query source. The unchanged displayed Host plan can use public fallback registries. Potential mirror updater archives are compared with canonical npm, but the Host downloads again, so installation and recovery are not atomic byte replacements. No global registry setting is changed.',
      publishedVersionShown: 'Newer published version',
      queryGithubSource: 'This updater’s fixed GitHub repository · main HEAD, not a release',
      querySource: 'Version query source',
      querySourceScope: 'This version result applies only to this query source, not every source.',
      querySourceUnknown: 'Source not verified',
      queuing: 'Submitting confirmed updates…',
      'quick.available': 'Update available',
      'quick.check-failed': 'Version check failed',
      'quick.local-source': 'Local install · no online updates',
      'quick.manual-update-candidate': 'Online update blocked · manual update may be possible',
      'quick.manual-update-verified': 'Manual update steps available',
      'quick.needs-restart': 'Needs a DSH restart',
      'quick.no-compatible': 'No compatible release',
      'quick.no-online-replacement': 'Not updatable online in this Host',
      'quick.not-checked': 'Not checked',
      'quick.not-in-scan': 'Outside online checks',
      'quick.preflight-failed': 'Update pre-check failed; retry',
      'quick.recovery-required': 'Recovery available',
      'quick.unavailable': 'Not updatable here',
      'quick.up-to-date': 'Up to date',
      'reason.archive-unavailable': 'The official archive is unavailable; this update is not admitted.',
      'reason.core-service-takeover': 'The update changes core Host service wiring compared with the installed version.',
      'reason.dependency-graph-changed': 'The installed dependency tree changed after the read-only check. Recheck the current state before replacing.',
      'reason.dependency-graph-limit': 'The dependency graph exceeded the bounded verification budget. This is not proof of corruption; it requires separate review.',
      'reason.dependency-graph-update-requires-separate-review': 'A resolved dependency declares an unsupported layout (alternate source, install scripts or an unstable version).',
      'reason.dependency-not-resolved': 'An installed dependency could not be located for read-only verification. Inspect the package state in the official manager before retrying.',
      'reason.dependency-path-unsupported': 'A dependency contains an unsupported linked or unsafe path. Its graph cannot be verified by this update path.',
      'reason.dependency-runtime-reload-unverified': 'Safe no-restart updating is not supported on this stock Host path. This updater blocks the risk; it does not fix Host reload or automatically restart DSH.',
      'reason.dependency-source-unsupported': 'A dependency uses an unreviewed source or Host/runtime package. Use an independently reviewed installation path.',
      'reason.download-size-limit': 'The archive exceeds the preflight size budget; it was not admitted.',
      'reason.dynamic-or-included-patch-unsupported': 'Unreviewed dynamic or nested plugin declarations prevent this update.',
      'reason.file-sharing-conflict-observed': 'A file sharing conflict was observed. Close the application using the file if known, then retry.',
      'reason.high-impact': 'High-impact plugin: confirm task handling and verify activation afterward.',
      'reason.host-dependency': 'Shared Host dependency changes require a Host restart.',
      'reason.host-runtime-dependencies': 'Declares @deepseek-ai runtime dependencies; this path is not yet verified. This is not proof that it replaces the Host.',
      'reason.identity-store-unverified': 'Installation/recovery records cannot be verified. Stop management attempts and inspect the official manager; do not overwrite the records.',
      'reason.incompatible-version': 'The published target is incompatible with this DSH version.',
      'reason.installed-original-unverified': 'Installed files differ from the public archive. Inspect them in the official manager.',
      'reason.integrity-mismatch': 'Archive integrity verification failed. Inspect its source before updating.',
      'reason.legacy-archive-source-requires-migration': 'An older Doctor update installed this plugin from a local archive. Automatic source migration is refused; review migration with the official manager.',
      'reason.legacy-derived-generation-requires-reinstall': 'An older updater installed a rewritten local generation here. Its running entries load generated files that the published package does not ship, so replacing it in place cannot activate them. Reinstall the published version with the official manager (remove, then add), then restart DSH.',
      'reason.management-or-shipped-bundle': 'This component is managed with the Host version or requires independent updating.',
      'reason.manual-update-archive-unsupported': 'The archive is outside the supported manual update conditions.',
      'reason.manual-update-cli-unavailable': 'A verified Desktop CLI command could not be prepared for this profile.',
      'reason.manual-update-rollback-unverified': 'The exact rollback package could not be verified. Keep the installed version.',
      'reason.manual-update-selection-changed': 'The version or update conditions changed. Check for updates again.',
      'reason.manual-update-unavailable': 'Manual update could not be verified for this installation. No changes were made.',
      'reason.migration-not-admitted': 'Migration requires an identified earlier ordinary Doctor archive with no unresolved operation. Other sources must be reviewed in the official manager.',
      'reason.migration-outcome-unknown': 'The migration has no verified final result. Inspect installed state and the official manager; do not automatically repeat it.',
      'reason.migration-state-changed': 'The archive installation changed during migration preparation. Refresh and review the same-version migration again.',
      'reason.mirror-archive-mismatch': 'Mirror archive bytes differ from the official archive. Update refused.',
      'reason.mirror-archive-unavailable': 'The mirror archive is unavailable. Check again later.',
      'reason.mirror-runtime-metadata-mismatch': 'Mirror runtime declarations differ from the official archive. Update refused.',
      'reason.mirror-version-unavailable': 'The mirror does not provide this version; this update is not admitted.',
      'reason.native-or-shared-runtime': 'Native or shared runtime dependencies cannot be safely replaced by this online updater.',
      'reason.native-payload-not-hot-replaceable': 'This plugin loads native binaries; the Host keeps them locked, so neither the update nor a rollback can replace them. Update it with the official manager.',
      'reason.no-compatible-stable-version': 'No newer compatible stable version was offered.',
      'reason.not-profile-installed': 'Not installed as a profile dependency.',
      'reason.online-update-gate-unavailable': 'The required safe-task gate or staging support is unavailable; no updates are allowed.',
      'reason.package-archive-fetch-failed': 'The update archive could not be downloaded. Check again later.',
      'reason.package-metadata-fetch-failed': 'Package details could not be downloaded. Check again later.',
      'reason.package-moved': 'The Host runtime resolution detected a moved package mapping and requires a DSH restart.',
      'reason.package-preflight-changed': 'Package or installed-state evidence changed after checking. Check again.',
      'reason.package-preflight-failed': 'Package preflight did not pass; it does not authorize replacement.',
      'reason.package-preflight-unavailable': 'Package preflight is unavailable. Check the installed updater version.',
      'reason.package-version-unverified': 'The installed package identity or version could not be verified.',
      'reason.peer-graph-change': 'Historic refusal: the target changed Host peer declarations. Current versions verify peers after installation.',
      'reason.preflight-network-failed': 'The read-only pre-check hit a network error before any policy decision; retry the check.',
      'reason.public-archive-redirect-unsupported': 'The archive redirects to an unapproved address. Preflight stopped.',
      'reason.recorded-recovery-only': 'Only a previously recorded failed update has a recovery target.',
      'reason.recovery-archive-unavailable': 'The recorded recovery archive is unavailable or cannot be verified.',
      'reason.recovery-source-changed': 'The installed source changed since this failure; check current state before recovery.',
      'reason.registry-handoff-unavailable': 'The public Host exact-version registry update path is unavailable.',
      'reason.registry-metadata-unavailable': 'The public source did not provide package details. Check again later.',
      'reason.registry-origin-changed': 'The effective query source changed during the check. Recheck before preparing any update.',
      'reason.registry-origin-unsupported': 'This query source is not admitted for online replacement; no source is silently migrated.',
      'reason.registry-origin-unverified': 'The actual query source could not be verified; online replacement remains blocked.',
      'reason.registry-update-outcome-unknown': 'A registry update or recovery has no verified final result. Check the official manager; do not resend it automatically.',
      'reason.registry-updates-only': 'This version queries registry packages; Git or linked packages need an independent update path.',
      'reason.restart-required': 'The Host cannot replace this target online.',
      'reason.self-github-network': 'GitHub cannot be read. Check network access and retry the check; no update was started.',
      'reason.self-github-no-newer-version': 'The main branch has no higher stable package version.',
      'reason.self-github-object-mismatch': 'GitHub object hashes could not be verified; no update is allowed.',
      'reason.self-github-pack-policy-unsupported': 'Git packaging or dependency controls changed; independent review is required.',
      'reason.self-github-rate-limited': 'GitHub refused this unauthenticated check. Wait and retry; no token is requested or stored.',
      'reason.self-github-source-unsupported': 'Only this updater’s fixed public GitHub repository at a full commit is supported. Reinstall a pinned version through the official manager.',
      'reason.self-github-tree-unsupported': 'The commit contains unsupported files or Git tree modes; use the official manager after review.',
      'reason.self-host-registry-plan-unsupported': 'The Host source plan contains a private, unknown or unsupported source; only verified official npm and the fixed public mirror are admitted.',
      'reason.self-installed-original-unverified': 'Installed files do not match the original package or fixed GitHub commit; self-update is refused.',
      'reason.self-public-mirror-confirmation-required': 'Public-mirror self-update requires its additional source-risk acknowledgement.',
      'reason.self-query-origin-unverified': 'The actual public npm query source could not be verified; self-update remains blocked.',
      'reason.self-registry-metadata-unavailable': 'The target or previous registry version is unavailable; Host recovery cannot be prechecked.',
      'reason.self-runtime-graph-changed': 'The target changes Host requirements or its runtime graph; independent updating is required.',
      'reason.self-update-blocked': 'The updater is excluded from ordinary batches; review its independent self-update path.',
      'reason.self-update-handoff-unavailable': 'This Host does not provide the required independent update path.',
      'reason.self-update-host-not-active': 'The updater does not have its expected active Host row. Check official plugin state.',
      'reason.self-update-outcome-unknown': 'A previous self-update has no final evidence; inspect the official manager before another update.',
      'reason.self-update-public-origin-required': 'Self-update requires a verified public npm query source; a mirror or other source is not silently migrated.',
      'reason.self-update-registry-required': 'Self-update requires a registry install or this repository pinned to a full commit. Local links and unpinned Git sources are not migrated.',
      'reason.self-update-separate-confirmation': 'Select the updater separately from normal plugin batches.',
      'reason.self-yaml-dependency-unsupported': 'The target must pin the already verified yaml dependency version.',
      'reason.self-yaml-version-unverified': 'The installed yaml dependency differs from the reviewed version; use the official manager.',
      'reason.sidebar-dependency-transition-unverified': 'Historic refusal for the removed fixed Better Sidebar version pair.',
      'reason.source-identity-unverified': 'The installed archive identity could not be verified.',
      'reason.state-changed': 'Plugin state changed; refresh and review again.',
      'reason.union-canonical-source-required': 'Only a verified public original archive can be prepared.',
      'reason.union-compaction-evidence-changed': 'The check for retiring old runtime files changed. No replacement was made; check for updates again.',
      'reason.union-current-dependency-changed': 'The installed dependency closure changed since it was recorded.',
      'reason.union-current-version-mismatch': 'The installed generation does not match its recorded version.',
      'reason.union-declaration-changed': 'The generated dependency declaration no longer matches the inspected package. Prepare again.',
      'reason.union-dependency-unresolved': 'A declared dependency could not be resolved to an inspected copy.',
      'reason.union-generation-confirmation-required': 'The derived local generation source requires an additional acknowledgement.',
      'reason.union-generation-outcome-unknown': 'The generation update or recovery has no verified final outcome; do not resend it.',
      'reason.union-host-contract-changed': 'The built generation does not match the inspected declaration. Prepare again.',
      'reason.union-package-contract': 'The archive does not declare the single static ESM entry this route requires.',
      'reason.union-public-exact-inventory': 'An installed dependency copy differs from its public archive bytes.',
      'reason.union-preflight-changed': 'The checked update changed. Check again before confirming.',
      'reason.union-retention-limit': 'Too many old runtime generations are still retained. If offered, use Update after restarting DSH.',
      'reason.union-source-identity': 'The public archive identity or version does not match the requested package.',
      'reason.union-version-unsupported': 'This target is not a newer stable source/destination this route can inspect.',
      'reason.version-metadata-incomplete': 'Version metadata is incomplete or the lookup window omits candidates. No latest-version or safe-update conclusion is inferred.',
      'reason.version-query-failed': 'Published versions could not be queried.',
      'reason.wsl-archive-preflight-failed': 'WSL archive preflight failed before any installation; review diagnostics.',
      'reason.wsl-archive-preflight-unavailable': 'The WSL archive inspector is unavailable; verify updater activation.',
      'reason.wsl-archive-requires-new-review': 'The WSL archive bytes differ from the verified build.',
      'reason.wsl-candidate-archive-changed': 'The WSL candidate digest changed after inspection; check again.',
      'reason.wsl-client-contract-changed': 'The WSL Client injection contract changed.',
      'reason.wsl-declaration-review-required': 'The new version adds a declaration expression that has not been reviewed.',
      'reason.wsl-export-contract-changed': 'WSL exports or resource targets do not match generation packaging constraints.',
      'reason.wsl-foreign-preset-module': 'The new version loads a module outside this plugin or the shipped DSH packages.',
      'reason.wsl-generation-outcome-unknown': 'The prior WSL update/recovery outcome is unknown; do not resend or recover automatically. Inspect the official manager.',
      'reason.wsl-native-resource-contract-changed': 'The WSL archive contains an unsupported native resource path; it was not installed.',
      'reason.wsl-online-not-supported': 'WSL updates use the verified generation path; unsupported future versions require another verification.',
      'reason.wsl-package-resolution-contract-changed': 'WSL package resolution or install declarations changed; no installation was performed.',
      'reason.wsl-peer-contract-changed': 'The WSL Host peer contract changed.',
      'reason.wsl-provider-contract-changed': 'The WSL service/preset declaration differs from the generation contract; this is not a version allowlist.',
      'reason.wsl-retained-generation-limit': 'Retained WSL generations reached the safety limit; old resources are not silently deleted.',
      'reason.wsl-runtime-dependency-contract-changed': 'The WSL candidate introduces a different runtime dependency contract.',
      'reason.wsl-structure-changed': 'The new version changes the rows or core overrides this plugin declares.',
      'reason.wsl-version-format-unsupported': 'The WSL target is not a supported stable version identity.',
      'reason.wsl-version-not-yet-verified': 'This WSL version has not yet passed runtime-generation verification.',
      reasonTitle: 'Online update conditions',
      recoveryHelp: 'Only the previous package recorded for this failed operation can be restored. Review its version and task policy; no arbitrary downgrade is accepted.',
      recoveryOutcome: 'Previous-version recovery result',
      recoveryRequired: 'Recovery requires your review',
      recoveryTarget: 'Recorded recovery version',
      refresh: 'Refresh installed state',
      'registryCheck.failed': 'Registry installation not verified',
      'registryCheck.unknown': 'Registry source unknown',
      'registryCheck.verified': 'Registry installation preserved',
      registryHandoffSafety: 'Normal npm updates preserve registry installation through the official Host updater. Prepared archives are preflight evidence: the Host downloads again using its existing fallback settings, and installation/rollback may fail. WSL generation packages remain local archives.',
      registrySourceVerification: 'npm source and official update eligibility',
      renderFailed: 'The update panel could not render. Refresh the page; no operation is automatically retried.',
      reportCopied: 'Diagnostic report copied to the clipboard',
      reportFailed: 'Could not copy automatically. Select the JSON below and copy it manually.',
      reportHint: 'Paste this JSON with your feedback; it contains versions, error codes and sanitized messages, not your files.',
      reportLoading: 'Preparing diagnostic report…',
      reportUnavailable: 'Could not retrieve the diagnostic report. Try again.',
      requestFailed: 'The request did not complete.',
      restartApplied: 'Finished after the restart',
      restartHelp: 'This target needs a Host restart and cannot meet the online-update policy. DSH is not restarted automatically.',
      restartPending: 'Waiting for the next DSH start to finish this update',
      restartRollback: 'This profile cannot replace the plugin while DSH runs. The previous version was restored; update it after a DSH restart or with the official plugin manager.',
      restartRolledBack: 'Rolled back after the restart',
      restartUnknown: 'The restart verification could not be confirmed',
      restore: 'Review previous-version recovery',
      restoreResults: 'Previous-version recovery results',
      restoring: 'Restoring recorded previous version',
      resultDetails: 'Result and recovery details',
      reviewing: 'Reviewing selected updates…',
      reviewingMigration: 'Reviewing source migration…',
      reviewingRestore: 'Checking recorded recovery…',
      rowDetails: 'Details',
      rows: 'Active / enabled Host rows',
      running: 'Updating selected plugins',
      runningDetail: 'Replacement runs sequentially under your confirmed task policy. Failure or restart-required stops later targets; recorded recovery has its own result. New formal steps wait, but setup, prompt assembly, maintenance and external workers are not globally frozen.',
      runtime: 'DSH version',
      'runtime.disabled': 'Disabled; generation code not executed',
      'runtime.unknown': 'Running generation unverified',
      'runtime.verified': 'Generation verified',
      safety: 'DSH stays open for online updates. Wait for current tasks by default; stopping requires separate consent. WSL candidates are checked against public archives and the generation contract, not a fixed version list. The 0.26.2 → 0.29.0 path passed isolated Host tests. Existing sessions may retain their prior presets.',
      scan: 'Check all updates',
      'scan.phase.complete': 'Check complete',
      'scan.phase.preflight': 'Verifying update packages',
      'scan.phase.versions': 'Querying published versions…',
      scanHint: 'The check changes nothing. Eligible updates can be selected; some plugins can update after restarting DSH.',
      scanProgressLabel: 'Checking {name} ({done}/{total})',
      scanning: 'Checking published versions…',
      select: 'Select',
      selectAll: 'Select all available',
      selectFirstBatch: 'Select first 20 available',
      selectedCount: 'Selected',
      selfCheckHelp: 'The updater has a separate update path. Click Check all updates to review its version and source; never mix it into a normal batch.',
      selfContinuing: 'The old panel may unload. The independent Host operation continues; the new panel reads a separate bounded result receipt. DSH is not restarted automatically.',
      selfGateHelp: 'Tasks are coordinated before handoff. When the old updater unloads its gate is released; new work is not frozen throughout Host replacement.',
      selfHandedOff: 'Handed to the official Host manager',
      selfHelp: 'Select the updater separately. The official Host manager installs it and handles its own rollback; this panel may disappear and reload.',
      selfMode: 'Updater self-update · Host handoff',
      selfResult: 'Updater self-update evidence',
      selfStop: 'Confirm task stopping and hand off',
      selfUnknown: 'Self-update result is unknown. Check installed state and the official manager; never automatically resend the update.',
      selfWait: 'Confirm, wait for idle and hand off',
      showReport: 'Report JSON (select and copy)',
      showResultDetails: 'Technical details',
      skippedVersion: 'Not checked online',
      source: 'Source',
      'source.git': 'Git',
      'source.local': 'Local / linked',
      'source.other': 'Other / protected',
      'source.registry': 'Registry',
      'sourceCheck.failed': 'Source commit mismatch',
      'sourceCheck.unknown': 'Source commit unknown',
      'sourceCheck.verified': 'Expected source commit verified',
      sourcePublicOnly: 'Normal updates use verified public npm sources, including explicitly confirmed public mirrors where supported. Archive provenance, source migration, and update confirmation are checked separately.',
      sourceVerification: 'Source commit verification',
      stage: 'Last stage',
      'stage.enable': 'Host activation',
      'stage.install': 'Package installation',
      'stage.remove': 'Removal',
      staging: 'Preparing target files',
      stagingDetail: 'Target and recorded previous archives are prepared and verified before replacement. Current tasks continue during preparation; the confirmed task policy runs afterward.',
      stale: 'The prepared versions or confirmation changed or expired. Refresh and review again.',
      startTime: 'Process start time',
      'state.active': 'Host rows active',
      'state.inactive': 'Inactive',
      'state.missing': 'Package unavailable',
      'state.partial': 'Partially active',
      'state.unknown': 'Unknown',
      status: 'Status',
      'status.available': 'Update available',
      'status.blocked': 'Blocked',
      'status.error': 'Check failed',
      'status.failed': 'Failed',
      'status.handed-off': 'Host handoff',
      'status.migrated': 'Source migrated',
      'status.not-checked': 'Not checked',
      'status.preparing': 'Preparing',
      'status.recovery-required': 'Recovery required',
      'status.restart-required': 'Host restart required',
      'status.restored': 'Restored',
      'status.restoring': 'Restoring',
      'status.skipped': 'Skipped',
      'status.unknown': 'Unknown',
      'status.up-to-date': 'Up to date',
      'status.updated': 'Updated',
      'status.updating': 'Updating',
      'status.waiting': 'Waiting',
      'step.cancelling-active': 'Requesting cancellation of current Agent tasks',
      'step.checking': 'Checking compatibility',
      'step.installing': 'Installing target',
      'step.preparing': 'Preparing target files',
      'step.removing': 'Stopping / removing old version',
      'step.restoring': 'Restoring previous version',
      'step.stopping-current-tasks': 'Stopping current Agent tasks with your explicit approval',
      'step.updating': 'Updating target',
      'step.verifying': 'Verifying Host activation',
      'step.waiting-for-idle': 'Waiting for safe idle',
      steps: 'Observed steps',
      stopConsent: 'I explicitly agree to stop all running Agent tasks in this profile and clear their queued input. I have saved my work; already completed operations cannot be undone.',
      stopPolicy: 'Stop current Agent tasks before replacement',
      stopPolicyHelp: 'Request cancellation only for Agent tasks running when you click Confirm; clear their queued input and wait for admitted work to settle. Tasks started later are waited for, not stopped. External terminals and independent Workers are not killed.',
      taskPolicy: 'Tasks before updating',
      time: 'Time',
      timeout: 'The read exceeded its deadline. Retry the check; this is not proof that an update failed.',
      'timing.commitMs': 'Confirmed task phase',
      'timing.executionMs': 'Install, activate and verify',
      'timing.planningMs': 'Prepare update plan',
      'timing.prepareMs': 'Final pre-install checks',
      'timing.scanMs': 'Compatibility scan',
      'timing.totalMs': 'Total after confirmation',
      'timing.waitMs': 'Wait for Agent tasks',
      timings: 'Recorded phase durations (ms)',
      title: 'Plugin online updates',
      to: 'To',
      toCommit: 'Target commit',
      transportFailed: 'The Host could not be reached or returned an invalid answer. No update outcome is inferred.',
      uncheckedHint: 'Run the version check before selecting updates.',
      unionGenerationSafety: 'This plugin cannot be reloaded in the running Host because its dependency closure is reused. The updater installs a verified complete-dependency generation under a fresh path while DSH stays open. The original code is preserved, but installation becomes a Doctor-owned local archive, not an npm installation; built-in Versions eligibility is not preserved. The plugin temporarily unloads and recovery may fail.',
      unionGenerationSource: 'Doctor-owned local dependency generation · original npm bytes verified',
      unionRuntimeVerification: 'Exact running dependency generation',
      'unionSource.failed': 'Local generation source not verified',
      'unionSource.unknown': 'Local generation source unknown',
      'unionSource.verified': 'Local generation source verified; built-in Versions not preserved',
      unionSourceVerification: 'Derived local dependency generation source',
      unknown: 'Unknown',
      unknownHelp: 'No complete diagnostic establishes the exact cause. Unknown results are never labelled updated.',
      unknownOperation: 'The recorded outcome is unknown. Recheck installed state before retrying.',
      'update.available': 'Ready to prepare confirmation; rechecked before execution',
      'update.blocked': 'Conditions not met',
      'update.no-update': 'No selectable newer version',
      'update.not-checked': 'Not checked',
      'update.preflight-passed': 'Package preflight passed; ready to review',
      updateSelected: 'Update selected',
      'version.available': 'Newer compatible stable version found',
      'version.error': 'Version check failed',
      'version.no-compatible-version': 'Newer published version found, but no eligible stable update candidate',
      'version.not-checked': 'Not checked',
      'version.skipped': 'Not included in the online check',
      'version.unknown': 'Could not determine whether a compatible newer version exists',
      'version.up-to-date': 'No newer stable version found on the current query source',
      versionCheck: 'Version check',
      waitPolicy: 'Wait for current tasks to finish naturally (Default)',
      waitPolicyHelp: 'Do not cancel current Agent tasks. After their drivers become idle, temporarily defer new formal steps during replacement.',
      waiting: 'Waiting for current tasks to finish naturally',
      waitingDetail: 'Existing Agent drivers are coordinated; new formal steps wait during replacement. Agent creation, prompt/tool assembly, maintenance and independent workers are not frozen.',
    };
    const ZH = {
      acknowledge: '我已核对所选插件版本，并理解对整个配置的影响。',
      acknowledgeGithubSelf: '我已核对固定仓库和完整目标提交，理解主分支、依赖来源及恢复风险；旧门禁在卸载时结束，缺失的最终结果仍为未知。',
      acknowledgeMigration: '我已核对同一版本、从归档迁回 npm 的来源变化，以及临时卸载或恢复旧归档的风险。',
      acknowledgeMirror: '我明确接受本次公共镜像来源、宿主可能使用 fallback 重新下载，以及安装／恢复风险；这不表示确认未披露的传输计划。',
      acknowledgePublicFallback: '我接受下方公共备用源计划、镜像／重新下载和恢复风险，不要求更改我的源设置。',
      acknowledgeRestore: '我已核对记录的恢复版本，并理解对整个配置的影响。',
      acknowledgeSelf: '我已核对版本，并理解旧任务门禁在卸载时结束，缺失的最终结果仍为未知。',
      acknowledgeUnionGeneration: '我接受完整依赖代际的本地归档来源、插件短暂卸载，以及分别核验的恢复风险。',
      actions: '详情',
      activationHelp: '加载失败不证明是 Windows 文件锁，请查看保留的首次失败与恢复结果。',
      activeHelp: '宿主活跃状态不证明目标插件全部功能或浏览器同步正常。',
      activeTasks: '当前运行中的智能体任务',
      application: '应用',
      archiveSourceIdentity: '本地归档 · 已核验 npm 出处',
      availableCount: '可更新',
      batchApplied: '所选项目均已完成。',
      batchCancelled: '批次已取消。',
      batchFailed: '批次未全部完成。请查看失败项的原因；后续项目可能已跳过。',
      batchLimit: '每批最多确认 20 个目标；本批结束后可继续选择其余更新。',
      batchPreflightFailed: '更新前检查未通过，没有开始安装。',
      batchRestart: '有项目需要重启 DSH。重启后请重新检查安装状态。',
      batchResults: '逐项更新结果',
      cancel: '取消',
      cancelWait: '取消等待中的批次',
      cancelWaitHelp: '只能取消尚未开始更新的批次；此操作不能撤销已完成的更新。',
      cancelledWait: '已请求取消，正在重新核对宿主实际状态…',
      candidateUnconfirmed: '已发现发布版本，更新候选仍未确定',
      checkProgress: '重新检查进展',
      'class.activation-failed': '已安装，但宿主加载失败',
      'class.active': '宿主条目活跃',
      'class.file-sharing-conflict': '已观察到文件共享冲突',
      'class.incompatible-version': '版本不兼容',
      'class.operation-failed': '管理操作失败',
      'class.package-missing': '包不可用',
      'class.permission-failed': '权限或文件使用失败',
      'class.possible-file-conflict': '可能存在文件共享冲突',
      'class.restart-required': '需重启宿主',
      'class.runtime-inactive': '部分宿主条目未活跃',
      'class.unknown': '证据不足',
      clearSelection: '取消全选',
      clientSync: '网页插件组件',
      clientSyncFailed: '部分插件组件未能在当前页面加载',
      clientSyncHelp: '本页面状态与包安装、宿主加载分开显示，不证明插件功能、其他页面或已有 WSL 会话已换代。',
      clientSyncIdle: '当前未报告本页面同步错误',
      clientSyncRefreshFirst: '脚本已加载，但未注册网页组件。请先刷新当前页面；刷新不会重装插件。',
      clientSyncRetry: '重试本页面同步',
      clientSyncRetryHelp: '这与安装和宿主加载结果分开。可先重试，仍失败时择机刷新当前页面；这两步都不会重装插件。',
      clientSyncUnknown: '本页面同步状态未知',
      clientSyncing: '正在同步本页面…',
      closeDetails: '收起详情',
      compatibleVersionShown: '兼容更新候选',
      confirm: '确认并排队更新',
      confirmImpact: '请核对下面每个插件与版本。变更影响该配置的所有会话；请选择如何处理当前智能体任务，默认等待自然结束。',
      confirmMigrationImpact: '从 npm 重新安装此插件的同一版本，不是升级。变更影响当前配置的所有会话，期间可能暂时卸载插件。',
      confirmMigrationStop: '确认停止任务并迁移',
      confirmMigrationTitle: '确认从归档迁回 npm 来源',
      confirmMigrationWait: '确认迁移并等待空闲',
      confirmRestoreImpact: '只恢复此次失败对应的旧包。变更影响整个配置；默认等待当前智能体任务结束。',
      confirmRestoreStop: '确认停止任务并恢复',
      confirmRestoreTitle: '确认恢复此次失败记录的旧版',
      confirmRestoreWait: '确认恢复并等待空闲',
      confirmSafety: '不会自动关闭或重启 DSH，停止任务必须额外同意。宿主加载、本页面同步和已有 WSL 会话代际是不同的观察结果。',
      confirmSelfImpact: '此次只升级更新器。安装与恢复交给独立的官方宿主管理器，不走普通批次执行器。',
      confirmSelfTitle: '确认更新器自身升级',
      confirmStop: '确认停止任务并更新',
      confirmTitle: '确认所选在线更新',
      confirmWait: '确认并等待空闲',
      conflictHelp: '核对文件使用证据；本面板不关闭进程、不强制释放句柄。',
      continuing: '离开面板不会取消已确认的宿主批次；重新打开或刷新状态可恢复查看进展。',
      copied: '已复制',
      copy: '复制脱敏 JSON',
      copyFailed: '无法访问剪贴板，请选择可见 JSON 手动复制。',
      copyReport: '复制错误报告',
      copyReportAll: '复制诊断报告',
      currentVersion: '当前版本',
      dependencyClosureHint: '会从公共 npm 下载 {packages} 个依赖包（{size}），逐个校验归档后放进新的代际。',
      dependencyClosurePlanned: '此更新需要先从公共 npm 下载 {packages} 个依赖包，之后才能准备代际。',
      oldGenerationsCompacted: '已确认上次的 DSH 进程退出，本次更新会精简不再使用的旧运行文件。',
      detail: '脱敏原始详情',
      detailDoctorHelp: '此区由社区更新器提供，不是宿主内置 Versions 列表。它检查更新器管理的归档安装，不伪装成 npm 来源。',
      detailDoctorManual: '请从左侧打开“插件在线更新”核对并确认；此区不能安装或迁移插件。',
      detailDoctorOpen: '在插件在线更新中处理',
      detailDoctorProbe: '检查更新器记录与版本',
      detailDoctorReadOnly: '检查只读；更新或迁移来源需要到“插件在线更新”分别核对并确认。',
      detailDoctorTitle: '插件在线更新 · 独立检查',
      detailDoctorUnmanaged: '没有核验到匹配的更新器归档记录，请通过官方管理器核对安装来源。',
      detailTruncated: '详情预览已截断；“复制脱敏 JSON”保留收到的完整结果。',
      diagnose: '重新诊断',
      diagnosis: '详情／故障详情',
      diagnosticNote: '仅供排障的技术证据，已脱敏且不会上传。',
      diagnostics: '诊断与历史记录',
      empty: '未返回已安装的配置插件。',
      expired: '确认已过期，请取消后重新检查当前状态。',
      expires: '确认有效期至',
      externalBusy: '其他插件管理操作正在执行，请等待结束后再开始新批次。',
      feedbackLink: '带上诊断 JSON 反馈',
      feedbackNote: '遇到这个面板无法安全更新的插件，或者看不懂的结果？',
      files: '抽样文件',
      finished: '批次已结束',
      finishedDetail: '请逐项查看失败、跳过和需重启目标。安装命令成功不等于宿主加载成功。',
      from: '原版本',
      fromCommit: '原版本提交',
      githubConfirmSafety: '目标来自主分支 HEAD，不是签名 GitHub Release。上方所示完整提交已绑定，但宿主会再次下载；依赖沿用当前宿主安装源，并非原子替换。安装和旧提交恢复均可能失败，请保留官方管理器作为处理入口。',
      githubHead: 'GitHub 主分支 HEAD · 非 Release',
      githubHeadHelp: '版本读取自主分支；确认绑定下方完整提交号，不提供同版本提交或任意仓库更新。',
      githubRepository: '固定 GitHub 仓库',
      highImpact: '高影响插件：替换期间可能停止共享执行或文件服务。该警告不代表已验证其无间断热替换。',
      history: '最近更新证据',
      historyTruncated: '较旧或过大的诊断文本已按日志预算裁剪；安装身份与失败恢复目标单独保留。',
      'host.active': '预期宿主条目活跃',
      'host.disabled': '按选择保持禁用',
      'host.inactive': '宿主条目未活跃',
      'host.unknown': '宿主加载未知',
      hostDependenciesBadge: '⚠ 宿主包依赖',
      hostDependenciesWarning: '该插件把宿主包（{list}）声明成普通依赖：包管理器可能把它安装到 profile 根部，宿主可能因此停用对应的核心行。更新仍会照常尝试。',
      hostState: '当前宿主状态',
      hostVerification: '宿主加载',
      'info.public-fallback-may-use-mirror': '原有公共备用源计划可能使用固定镜像，需要额外确认。',
      'info.public-mirror-may-lag': '公共镜像可能落后于官方 npm；此版本结果仅针对镜像来源。',
      'info.reviewed-sidebar-client-removal': '历史提示：旧版固定侧边栏版本对已移除。',
      'install.applying': '正在应用宿主配置',
      'install.cancelling': '已请求取消安装器',
      'install.installing': '包安装器运行中',
      installProgress: '安装进展',
      installed: '已安装插件',
      installedVersionShown: '当前已装版本',
      intro: '检查兼容的插件新版并逐项核对结果。符合条件的版本可在线更新，部分插件可安排到下次启动 DSH 时更新。',
      itemRawDetail: '此项的脱敏详情',
      lastChecked: '上次版本检查',
      latestVersion: '版本检查结果',
      limitations: '检查限制与安全边界',
      loading: '正在读取当前状态…',
      lockChecked: '已完成只读抽样',
      lockIntro: '有界、只读的文件抽样与 Windows 进程使用检查；相关文件使用者不一定就是占用原因。',
      lockUnknown: '占用证据不完整或检查不受支持，不能据此判断“没有占用”。',
      locks: '检查文件占用',
      logBound: '仅显示有界尾部输出；实际结果以保留的管理结果为准。',
      logDetails: '最近的有界安装输出',
      manualArchiveHashes: '已核验归档的 SHA-256',
      manualCheck: '核验手动更新',
      manualChecking: '正在核验新版和回退包…',
      manualCopyInstall: '复制安装命令',
      manualCopyRollback: '复制回退命令',
      manualInstall: '确认 DSH 已完全退出后，在运行 DSH 的电脑上另开 PowerShell 执行。无需先卸载旧版。',
      manualQuit: '完成手头工作后，在 Windows 系统托盘彻底退出 DeepSeek Harness。仅关闭窗口或刷新页面不算退出。',
      manualReadOnly: '未安装插件，也未安排重启。已核验新旧归档，尚未在你的配置中运行新版。',
      manualRestore: '回退命令（仅在需要时执行）',
      manualRollback: '若新版不能正常使用，先再次彻底退出 DSH，再单独执行下面的回退命令。回退只恢复安装包，不撤销新版已经写入的设置或数据。',
      manualSave: '退出前请保存步骤。当前版本或来源变动后，请重新核验。如果回退使用本地归档，请保留原文件。',
      manualSourceChange: '这会把已核验的本地归档安装切换为 npm 安装；回退仍使用原本地归档。',
      manualSteps: '手动更新步骤',
      manualStop: '若安装失败或要求批准构建脚本，请先停下查看输出。不要删锁文件、开豁免或换源强装。',
      manualTarget: '安装命令',
      manualVerify: '命令成功后重新打开 DSH。在「插件」页核对确切版本和原先的启用状态，再试用插件，确认新版确实生效。',
      restartUpdateAction: '退出后更新',
      restartUpdateTitle: '安排下次启动 DSH 时更新',
      restartUpdateConfirm: '确认安排更新',
      restartUpdateReviewing: '正在核验新版和回退包…',
      restartUpdateScheduling: '正在安排更新…',
      restartUpdateCancelling: '正在取消已安排的更新…',
      restartUpdateImpact: '这只安排一次更新，并保留一份已核验的本地回退包。不再使用的旧归档会自动清理。不会替你退出 DSH 或停止任务，也不需要运行命令。',
      restartUpdateSteps: '完成手头工作后，从 Windows 系统托盘的 DeepSeek Harness 图标菜单选择「退出」，并在 24 小时内重新打开 DSH。仅关闭窗口或浏览器标签页不算退出。',
      restartUpdateDeadline: '请在此时间前重新打开 DSH',
      restartUpdateQueued: '已安排在下次启动 DSH 时更新',
      restartUpdateRunning: '等待任务空闲，随后安装并核验新版…',
      restartUpdateApplied: '新版已安装并通过核验',
      restartUpdateFailed: '安排的更新失败',
      restartUpdateCancelled: '已取消安排的更新',
      restartUpdateUnknown: '无法确认更新结果，请先查看状态，不要直接重试。',
      restartUpdateRolledBack: '已恢复到上一个版本',
      restartUpdateNeedsRestart: '请再次彻底退出并打开 DSH，以完成更新核验。',
      restartUpdateCancelQueue: '取消安排的更新',
      restartUpdatePollLost: '暂时无法读取进度，更新可能仍在运行。请刷新面板核对状态。',
      'quick.restart-update-candidate': '可彻底退出并重新打开 DSH 后更新',
      'quick.restart-update-queued': '已安排在下次启动 DSH 时更新',
      'quick.restart-update-running': '正在安装并核验新版…',
      'reason.union-restart-unavailable': '当前安装不能安排退出后更新。',
      'reason.union-restart-pending': '另一项已安排的更新尚未完成，请先查看其状态。',
      'reason.union-restart-not-queued': '该更新已不在等待队列中，请查看当前状态。',
      'reason.union-restart-expired': '已超过 24 小时的安排期限，更新未启动。',
      'reason.union-restart-interrupted': 'DSH 在结果核验前已关闭，不会自动重发更新。',
      'reason.union-restart-store-busy': '安排的更新状态正在变化，请先查看状态。',
      'reason.union-restart-record-invalid': '无法核验已安排的更新记录。',
      'reason.union-restart-selection-changed': '选中的更新已变化，请重新检查版本。',
      'reason.union-restart-runtime-changed': 'DSH 运行环境已变化，请重新检查版本。',
      'reason.union-restart-current-unverified': '无法核验当前插件或其正在运行的版本。',
      'reason.union-restart-update-failed': 'DSH 未能完成已安排的更新。',
      'reason.union-restart-resume-failed': '无法继续已安排的更新，请先查看诊断报告。',
      'reason.update-outcome-unknown': '本地归档更新或恢复没有已核验的最终结果，请核对官方管理器，不要自动重发。',
      'reason.version-not-admitted': '选中的版本已不适用于这次更新，请重新检查版本。',
      'reason.restart-handoff-pending': '另一项更新还需要在重启 DSH 后核验。',
      migrateSource: '核对迁回 npm 来源',
      migratingSource: '正在迁移来源',
      migrationHelp: '来源迁移不与批量更新混合，只改变安装来源、不升级版本，需要单独确认。',
      migrationResults: '来源迁移结果',
      migrationSafety: '只迁移已核验的旧更新器归档安装。版本号不变，保存来源改为 npm 规格，以恢复官方版本检查资格。安装失败可能需要恢复旧归档；仍需核对现有配置和任务影响。',
      mirrorFallbackConfigured: '准备时观察到宿主已配置备用来源',
      mirrorFallbackNotConfigured: '准备时未观察到宿主备用来源',
      mirrorFallbackUnknown: '宿主备用来源配置未核验',
      mirrorPlanFallback: '备用来源',
      mirrorPlanPrimary: '配置的首选来源',
      mirrorPlanResolved: 'pnpm 实际来源',
      mirrorPlanUnavailable: '本次未提供或绑定完整宿主安装源计划。fallback 和重新下载由宿主管理；这里仅显示所选来源及已有观察，不能视为完整计划已确认。',
      mirrorRegistryPlan: '准备时的宿主安装源计划证据',
      mirrorSafety: '本次使用固定公共 npm 镜像，镜像版本可能延迟。请分别核对准备的包和官方 npm 对照证据；宿主按其安装源计划重新下载，提供时才展示该计划，并非原子字节替换。安装和恢复可能失败，不会偷偷修改来源配置。',
      noAvailable: '目前没有可批量在线更新的插件。',
      noHistory: '暂无保留的操作记录。',
      noProcesses: '本次抽样未报告相关进程，未检查的文件或进程仍可能存在。',
      noResults: '暂无保留的逐项结果。',
      noValue: '未提供',
      notChecked: '尚未检查',
      notCompatibleCandidate: '没有可选正式版候选：可能不兼容、已弃用或未声明插件包',
      officialHistory: '官方按钮事件仅保留允许保存的状态和错误码，没有完整异常。',
      onlineUpdate: '在线更新',
      operationRawDetail: '本批次的脱敏详情',
      outcome: '结果',
      'outcome.applied': '已应用',
      'outcome.cancelled': '已取消',
      'outcome.failed': '失败',
      'outcome.overridden': '被覆盖',
      'outcome.recovery-required': '需要恢复',
      'outcome.restart-required': '需重启宿主',
      'outcome.unknown': '未知',
      ownHistory: '本面板保留了脱敏管理结果。',
      package: '插件',
      'package.failed': '包核验失败',
      'package.unknown': '包核验未知',
      'package.verified': '包版本已核验',
      packageVerification: '包安装核验',
      panel: '插件在线更新',
      persistence: '记录保存警告',
      phase: '批次阶段',
      'phase.finished': '已结束',
      'phase.handed-off': '宿主交接',
      'phase.interrupted': '已中断',
      'phase.running': '运行中',
      'phase.unknown': '未知',
      'phase.waiting': '等待中',
      phaseHost: '宿主卸载/安装/重载',
      phaseVerifyAfter: '装后核验',
      phaseVerifyBefore: '安装前校验',
      pid: 'PID',
      pollLimit: '自动进展检查达到 15 分钟上限，宿主批次未被取消；刷新状态可继续查看。',
      pollLost: '暂时无法读取进展，批次可能仍在等待或运行；不能据此认定成功、失败或回滚。',
      preflightRetryHint: '只读预检查遇到网络错误，不是策略拒绝；点「检查全部更新」即会重试。',
      processes: '相关文件使用进程',
      profile: '配置范围',
      progressUnknown: '进展未知',
      progressUnknownDetail: '保留最后观察结果，请重新核对当前状态，不能据此认定仍在执行。',
      'proxy.code.busy': '另一个插件操作正在执行。',
      'proxy.code.network': '网络请求失败。',
      'proxy.code.operation-error': '操作失败。',
      'proxy.code.proxy-connect-cancelled': '代理连接已取消。',
      'proxy.code.proxy-connect-failed': '无法建立代理连接。',
      'proxy.code.proxy-connect-refused': '代理拒绝了 CONNECT 请求。',
      'proxy.code.proxy-connect-timeout': '代理未在时限内响应。',
      'proxy.code.proxy-credentials-unsupported': '不支持带账号密码的代理。',
      'proxy.code.proxy-host-not-local': '只接受本机代理地址。',
      'proxy.code.proxy-path-unsupported': '代理地址不能包含路径。',
      'proxy.code.proxy-port-invalid': '代理端口无效。',
      'proxy.code.proxy-scheme-unsupported': '只支持本机 http:// 代理。',
      'proxy.code.proxy-settings-invalid': '代理设置无效。',
      'proxy.code.proxy-settings-write-failed': '代理设置保存失败。',
      'proxy.code.proxy-tls-failed': '经代理的安全连接握手失败。',
      'proxy.code.proxy-unavailable': '当前配置无法使用本地代理设置。',
      'proxy.code.proxy-url-invalid': '代理地址无效。',
      'proxy.code.timeout': '请求超过时限。',
      'proxy.code.transport': '宿主请求失败。',
      proxyAddress: '代理地址',
      proxyDirect: '直连',
      proxyEnable: '启用该代理',
      proxyFailed: '失败',
      proxyHint: '只影响本更新器自己的版本查询和下载。官方插件管理器与 pnpm 使用它们自己的网络设置，因此这里的代理不会加速安装本身。',
      proxyLocalOnly: '只接受本机 http:// 代理，例如 http://127.0.0.1:7890。SOCKS、https 代理、需要账号密码的代理和远程主机会被拒绝。',
      proxyMs: '耗时',
      proxyOk: '已连通',
      proxySave: '保存',
      proxySaved: '已保存。下一次版本检查或下载将使用该代理。',
      proxySettingsWarning: '已保存的代理设置无法读取，当前保持关闭。',
      proxySkipped: '未测试（尚未配置代理）',
      proxyTest: '测试连通性',
      proxyTestResult: '连通性结果',
      proxyTesting: '测试中…',
      proxyTitle: '本地代理（仅本更新器）',
      proxyViaProxy: '经代理',
      publicFallbackSafety: '版本查询来自官方 npm；下方原有宿主计划仍可能使用公共备用源。已核对可能使用的镜像更新器归档与官方 npm 一致，但宿主会重新下载，安装和恢复并非原子字节替换。不会改动你的全局源设置。',
      publishedVersionShown: '较新发布版本',
      queryGithubSource: '更新器固定 GitHub 仓库 · 主分支 HEAD，非 Release',
      querySource: '版本查询源',
      querySourceScope: '版本检查结果仅针对该查询源，不代表所有来源。',
      querySourceUnknown: '来源未确认',
      queuing: '正在提交已确认更新…',
      'quick.available': '可更新',
      'quick.check-failed': '版本检查失败',
      'quick.local-source': '本地安装 · 不参与在线更新',
      'quick.manual-update-candidate': '不能在线替换 · 可检查手动更新',
      'quick.manual-update-verified': '已核验手动更新包',
      'quick.needs-restart': '需重启 DSH 后更新',
      'quick.no-compatible': '无兼容正式版',
      'quick.no-online-replacement': '当前宿主无法在线替换',
      'quick.not-checked': '尚未检查',
      'quick.not-in-scan': '不参与在线检查',
      'quick.preflight-failed': '更新前检查失败，可重试',
      'quick.recovery-required': '可恢复旧版',
      'quick.unavailable': '暂不支持在线更新',
      'quick.up-to-date': '已是最新',
      'reason.archive-unavailable': '官方安装包不可用，本次未获准更新。',
      'reason.core-service-takeover': '该更新改动了宿主核心服务接线（与已安装版本不同）。',
      'reason.dependency-graph-changed': '只读检查后实际依赖树发生变化，请重新核对当前状态再替换。',
      'reason.dependency-graph-limit': '依赖图超过有界核验预算；这不证明包损坏，需要单独审查。',
      'reason.dependency-graph-update-requires-separate-review': '已解析的依赖声明了不支持的布局（替代来源、安装脚本或非稳定版本）。',
      'reason.dependency-not-resolved': '无法定位某项已安装依赖进行只读核验，请先通过官方管理器核对包状态再重试。',
      'reason.dependency-path-unsupported': '依赖包含不支持的链接或不安全路径，当前更新路径无法核验该依赖图。',
      'reason.dependency-runtime-reload-unverified': '当前原版宿主的这条路径不支持安全无重启更新。本更新器只拦截风险，不修复宿主热加载，也不会自动重启 DSH。',
      'reason.dependency-source-unsupported': '依赖使用了未审查来源或宿主／运行时包，需要独立审查的安装路径。',
      'reason.download-size-limit': '安装包超过预检大小上限，本次未获准更新。',
      'reason.dynamic-or-included-patch-unsupported': '插件包含尚未获准的动态或嵌套声明，需独立审查后更新。',
      'reason.file-sharing-conflict-observed': '有插件文件正在被占用。请先完成相关工作，再重试。',
      'reason.high-impact': '高影响插件，请确认任务处理方式并核对更新后的加载结果。',
      'reason.host-dependency': '共享宿主依赖变化需要重启宿主。',
      'reason.host-runtime-dependencies': '声明了 @deepseek-ai 范围的运行依赖，当前路径尚未验证；这不是已确认会替换宿主。',
      'reason.identity-store-unverified': '安装／恢复记录无法核验，已停止管理操作；请核对官方管理器，不要覆盖未知记录。',
      'reason.incompatible-version': '发布目标与当前 DSH 不兼容。',
      'reason.installed-original-unverified': '当前安装文件与公开原包不一致，请先在官方管理器核对。',
      'reason.integrity-mismatch': '更新包完整性校验失败，请先核对来源。',
      'reason.legacy-archive-source-requires-migration': '此前的更新器将此插件安装为本地归档；不会自动迁移来源，请通过官方管理器核对迁移方式。',
      'reason.legacy-derived-generation-requires-reinstall': '此插件是旧更新器改写的本地派生代际，其运行中的条目加载的是生成文件，原版包并不包含这些文件，因此原地替换无法完成激活。请通过官方管理器重新安装原版（先 remove 再 add），然后重启 DSH。',
      'reason.management-or-shipped-bundle': '此组件需随宿主版本管理或独立更新。',
      'reason.manual-update-archive-unsupported': '归档不满足手动更新条件。',
      'reason.manual-update-cli-unavailable': '无法为当前配置生成已核对的 Desktop 命令。',
      'reason.manual-update-rollback-unverified': '无法核验确切的回退包，请保留当前安装。',
      'reason.manual-update-selection-changed': '版本或更新条件已变，请重新检查。',
      'reason.manual-update-unavailable': '未能为当前安装核验手动更新。未做任何更改。',
      'reason.migration-not-admitted': '迁移仅接受已识别的旧普通更新器归档且无未解决操作，其它来源需通过官方管理器核对。',
      'reason.migration-outcome-unknown': '来源迁移没有已核验的最终结果，请核对实际安装和官方管理器，不要自动重复操作。',
      'reason.migration-state-changed': '准备迁移期间归档安装已变化，请刷新并重新核对同版本来源迁移。',
      'reason.mirror-archive-mismatch': '镜像安装包与官方原包内容不一致，已拒绝更新。',
      'reason.mirror-archive-unavailable': '镜像安装包不可用，请稍后重新检查。',
      'reason.mirror-runtime-metadata-mismatch': '镜像运行声明与官方原包不一致，已拒绝更新。',
      'reason.mirror-version-unavailable': '镜像未提供此版本，本次未获准更新。',
      'reason.native-or-shared-runtime': '原生或共享运行时依赖不能由此在线更新器安全替换。',
      'reason.native-payload-not-hot-replaceable': '该插件加载了原生二进制，宿主占用期间既不能替换也不能回滚，请用官方管理器更新。',
      'reason.no-compatible-stable-version': '未提供更高的兼容正式版本。',
      'reason.not-profile-installed': '不是此配置的已安装依赖。',
      'reason.online-update-gate-unavailable': '安全任务门禁或预备安装支持不可用，禁止执行更新。',
      'reason.package-archive-fetch-failed': '下载更新包失败，请稍后重新检查。',
      'reason.package-metadata-fetch-failed': '下载包详情失败，请稍后重新检查。',
      'reason.package-moved': '宿主运行时解析检测到包映射路径已变化，需要重启 DSH。',
      'reason.package-preflight-changed': '检查后安装包或安装状态已变化，请重新检查。',
      'reason.package-preflight-failed': '安装包预检未通过，不能据此执行替换。',
      'reason.package-preflight-unavailable': '安装包预检能力不可用，请核对更新器版本。',
      'reason.package-version-unverified': '无法核验已安装包的身份或版本。',
      'reason.peer-graph-change': '历史拒绝原因：新版变更了宿主依赖声明。当前版本改为安装后核验。',
      'reason.preflight-network-failed': '只读预检查在作出任何判定前遇到网络错误，请重新检查。',
      'reason.public-archive-redirect-unsupported': '更新包跳转到未获准的地址，已停止预检。',
      'reason.recorded-recovery-only': '只有此前记录的失败更新可提供恢复目标。',
      'reason.recovery-archive-unavailable': '记录的恢复归档不可用或无法通过核验。',
      'reason.recovery-source-changed': '失败后安装来源已变化，恢复前请核对当前状态。',
      'reason.registry-handoff-unavailable': '宿主公开的按精确版本 npm 更新路径不可用。',
      'reason.registry-metadata-unavailable': '查询源未能提供包详情，请稍后重新检查。',
      'reason.registry-origin-changed': '检查期间实际查询源发生变化，请重新检查后再准备更新。',
      'reason.registry-origin-unsupported': '当前查询源未获准用于在线替换，不会静默迁移来源。',
      'reason.registry-origin-unverified': '无法核验实际版本查询源，在线替换仍被阻止。',
      'reason.registry-update-outcome-unknown': 'npm 更新或恢复没有已核验的最终结果，请核对官方管理器，不要自动重发。',
      'reason.registry-updates-only': '此版本查询安装源包；Git 或本地链接需要独立更新路径。',
      'reason.restart-required': '宿主不能在线替换此目标。',
      'reason.self-github-network': '无法读取 GitHub，请检查网络后重试检查；尚未开始更新。',
      'reason.self-github-no-newer-version': '主分支没有更高的正式包版本。',
      'reason.self-github-object-mismatch': '无法核验 GitHub 对象摘要，禁止更新。',
      'reason.self-github-pack-policy-unsupported': 'Git 打包或依赖控制发生变化，需要独立审查。',
      'reason.self-github-rate-limited': 'GitHub 拒绝了此次无凭据查询，请稍后再试；不会索取或保存令牌。',
      'reason.self-github-source-unsupported': '仅支持更新器固定公开仓库的完整提交；请通过官方管理器安装固定提交版本。',
      'reason.self-github-tree-unsupported': '提交含不支持的文件或 Git 类型，需审查后由官方管理器处理。',
      'reason.self-host-registry-plan-unsupported': '宿主源计划包含私有、未知或不支持的来源；仅接纳已核验的官方 npm 和固定公共镜像。',
      'reason.self-installed-original-unverified': '已安装文件与原包或固定 GitHub 提交不一致，已阻止自身升级。',
      'reason.self-public-mirror-confirmation-required': '公共镜像自身升级需要额外确认来源风险。',
      'reason.self-query-origin-unverified': '无法核验实际公共 npm 查询源，自身升级仍被阻止。',
      'reason.self-registry-metadata-unavailable': '目标或旧版在安装源中不可用，无法预检宿主恢复路径。',
      'reason.self-runtime-graph-changed': '目标改变了宿主要求或运行图，需要独立更新。',
      'reason.self-update-blocked': '更新器不参与普通批次，请核对独立的自身升级路径。',
      'reason.self-update-handoff-unavailable': '当前宿主未提供所需的独立更新接口。',
      'reason.self-update-host-not-active': '更新器未具有预期活跃宿主条目，请核对官方插件状态。',
      'reason.self-update-outcome-unknown': '上次自身升级没有最终证据，请先核对官方管理器再更新。',
      'reason.self-update-public-origin-required': '自身升级要求已核验的公共 npm 查询源，不会静默迁移镜像或其它来源。',
      'reason.self-update-registry-required': '自身升级需要安装源包，或此仓库固定完整提交的安装；不迁移本地链接和未固定的 Git 来源。',
      'reason.self-update-separate-confirmation': '更新器需与普通插件批次分开勾选确认。',
      'reason.self-yaml-dependency-unsupported': '目标必须固定到当前已验证的 yaml 依赖版本。',
      'reason.self-yaml-version-unverified': '实际 yaml 依赖与已审查版本不同，请使用官方管理器。',
      'reason.sidebar-dependency-transition-unverified': '历史拒绝原因：旧版固定侧边栏版本对已移除。',
      'reason.source-identity-unverified': '无法核验已安装归档的身份。',
      'reason.state-changed': '插件状态已变化，请刷新后重新核对。',
      'reason.union-canonical-source-required': '只能准备已核验的公开原包。',
      'reason.union-compaction-evidence-changed': '旧运行文件的核验状态已变化，本次未替换该插件。请重新检查更新。',
      'reason.union-current-dependency-changed': '当前已装依赖闭包与记录不一致。',
      'reason.union-current-version-mismatch': '当前已装代际与记录的版本不一致。',
      'reason.union-declaration-changed': '生成的依赖声明与已检查的包不一致，请重新准备。',
      'reason.union-dependency-unresolved': '声明的依赖无法解析到可检查的副本。',
      'reason.union-generation-confirmation-required': '完整依赖代际的本地来源需要额外确认。',
      'reason.union-generation-outcome-unknown': '代际更新或恢复没有已核验的最终结果，请勿重发。',
      'reason.union-host-contract-changed': '生成的代际与已检查声明不一致，请重新准备。',
      'reason.union-package-contract': '原包不符合此路线要求的单一静态 ESM 入口声明。',
      'reason.union-public-exact-inventory': '某个已装依赖副本与公开原包字节不一致。',
      'reason.union-preflight-changed': '已核验的更新条件发生变化，请重新检查更新。',
      'reason.union-retention-limit': '旧运行代保留数量已达上限；如果出现「退出后更新」，可从那里继续。',
      'reason.union-source-identity': '公开原包身份或版本与请求的包不一致。',
      'reason.union-version-unsupported': '该目标不是此路线可检查的更高正式版本。',
      'reason.version-metadata-incomplete': '版本元数据不完整或查询窗口遗漏候选，不能据此认定已是最新或可安全更新。',
      'reason.version-query-failed': '无法查询发布版本。',
      'reason.wsl-archive-preflight-failed': 'WSL 原包预检查未通过，尚未尝试安装；请查看具体诊断。',
      'reason.wsl-archive-preflight-unavailable': 'WSL 原包检查服务不可用，请确认更新器已加载。',
      'reason.wsl-archive-requires-new-review': 'WSL 归档字节与已验证构建不同，需要重新检查。',
      'reason.wsl-candidate-archive-changed': '检查后 WSL 原包摘要变化，请重新检查，不复用旧确认。',
      'reason.wsl-client-contract-changed': '新版 WSL 客户端注入声明发生变化，需要单独核对。',
      'reason.wsl-declaration-review-required': '新版本新增了尚未审查的声明表达式。',
      'reason.wsl-export-contract-changed': 'WSL 导出或对应资源不符合代际包装条件。',
      'reason.wsl-foreign-preset-module': '新版本加载了本插件和 DSH 自带包以外的模块。',
      'reason.wsl-generation-outcome-unknown': '上次 WSL 更新／恢复结果未知，不能自动重发或恢复，请先核对官方管理器状态。',
      'reason.wsl-native-resource-contract-changed': 'WSL 存在未获准的原生资源路径，未执行安装。',
      'reason.wsl-online-not-supported': 'WSL 使用已验证的代际路径更新；未验证的未来版本需另行检查。',
      'reason.wsl-package-resolution-contract-changed': 'WSL 包解析或安装声明发生变化，未执行安装。',
      'reason.wsl-peer-contract-changed': '新版 WSL 的宿主依赖声明发生变化，需要单独核对。',
      'reason.wsl-provider-contract-changed': '新版 WSL 的服务／预设声明发生变化，未通过代际契约检查。不是版本号不在名单。',
      'reason.wsl-retained-generation-limit': '保留的 WSL 旧代达到安全上限；不会自动删除仍可能使用的旧资源。',
      'reason.wsl-runtime-dependency-contract-changed': '新版 WSL 引入了不同运行依赖，需要单独核对。',
      'reason.wsl-structure-changed': '新版本改动了这个插件声明的行或核心覆盖项。',
      'reason.wsl-version-format-unsupported': 'WSL 目标不是支持的正式版本格式。',
      'reason.wsl-version-not-yet-verified': '此 WSL 版本尚未通过代际更新验证。',
      reasonTitle: '在线更新条件',
      recoveryHelp: '只能恢复此次失败记录对应的旧包。请核对版本和任务政策，不接受任意降级。',
      recoveryOutcome: '旧版恢复结果',
      recoveryRequired: '需要核对恢复',
      recoveryTarget: '记录的恢复版本',
      refresh: '刷新安装状态',
      'registryCheck.failed': 'npm 来源未通过核验',
      'registryCheck.unknown': 'npm 来源未知',
      'registryCheck.verified': '保留 npm 安装来源',
      registryHandoffSafety: '普通 npm 更新通过官方管理器保留 npm 安装来源。准备的归档仅作预检证据，宿主会沿用现有 fallback 重新下载；安装和恢复均可能失败。WSL 代际包装仍使用本地归档。',
      registrySourceVerification: 'npm 来源与官方更新资格',
      renderFailed: '更新面板未能渲染，请刷新页面；不会自动重试任何操作。',
      reportCopied: '诊断报告已复制到剪贴板',
      reportFailed: '无法自动复制，请选中下面的 JSON 手动复制。',
      reportHint: '反馈时请附上这段 JSON；它包含版本、错误码和脱敏消息，不包含你的文件。',
      reportLoading: '正在生成诊断报告…',
      reportUnavailable: '未能获取诊断报告，请重试。',
      requestFailed: '请求未完成。',
      restartApplied: '重启后已完成',
      restartHelp: '此目标需要重启宿主，无法满足在线更新政策；本面板不会自动重启 DSH。',
      restartPending: '等待下次启动 DSH 完成更新',
      restartRollback: '这个配置范围无法在 DSH 运行时替换该插件。已恢复原版本；请在重启 DSH 后或用官方插件管理器更新。',
      restartRolledBack: '重启后已回滚原版本',
      restartUnknown: '重启后核验未能确定',
      restore: '核对并恢复记录的旧版',
      restoreResults: '旧版恢复结果',
      restoring: '正在恢复记录的旧版',
      resultDetails: '结果与恢复详情',
      reviewing: '正在检查所选更新…',
      reviewingMigration: '正在核对来源迁移…',
      reviewingRestore: '正在核验记录的恢复目标…',
      rowDetails: '详情',
      rows: '活跃 / 已启用宿主条目',
      running: '正在更新所选插件',
      runningDetail: '按确认的任务政策逐项替换。失败或需重启时停止后续项，记录的恢复有独立结果；暂缓新正式步骤，不保证全局冻结创建、提示组装、维护或外部 Worker。',
      runtime: 'DSH 版本',
      'runtime.disabled': '已停用；未执行代际代码',
      'runtime.unknown': '运行代际未核验',
      'runtime.verified': '已核验运行代际',
      safety: '在线更新时 DSH 保持打开：默认等待当前任务，停止任务需额外确认。WSL 新版按公开原包与代际契约检查，不再只限固定版本名单；0.26.2 → 0.29.0 已通过隔离宿主验证。已有会话可能保留旧预设。',
      scan: '检查全部更新',
      'scan.phase.complete': '检查完成',
      'scan.phase.preflight': '正在核对更新包',
      'scan.phase.versions': '正在查询发布版本…',
      scanHint: '检查不会修改插件。符合条件的更新可以勾选；部分插件可以安排退出后更新。',
      scanProgressLabel: '正在检查 {name}（{done}/{total}）',
      scanning: '正在查询发布版本…',
      select: '勾选',
      selectAll: '全选可更新项',
      selectFirstBatch: '选择前 20 个可更新项',
      selectedCount: '已选择',
      selfCheckHelp: '更新器支持独立检查；点击“检查全部更新”后核对版本及来源，不与普通批次混合。',
      selfContinuing: '旧面板可能卸载；独立宿主操作继续，新面板读取单独的有界结果记录。不会自动重启 DSH。',
      selfGateHelp: '交接前协调当前任务；旧更新器卸载时释放门禁，不保证宿主替换全程暂缓新任务。',
      selfHandedOff: '已交给官方宿主管理器',
      selfHelp: '请单独勾选更新器。安装和宿主自动恢复交给独立的官方管理器；旧面板可能消失后重新加载。',
      selfMode: '更新器自身升级 · 宿主交接',
      selfResult: '更新器自身升级证据',
      selfStop: '确认停止任务并交给宿主',
      selfUnknown: '自身升级结果未知，请核对安装状态及官方管理器；不会自动重发更新。',
      selfWait: '确认、等待空闲并交给宿主',
      showReport: '报告 JSON（可选中复制）',
      showResultDetails: '技术详情',
      skippedVersion: '不参与在线检查',
      source: '来源',
      'source.git': 'Git',
      'source.local': '本地 / 链接',
      'source.other': '其他 / 受保护',
      'source.registry': '安装源',
      'sourceCheck.failed': '来源提交不符',
      'sourceCheck.unknown': '来源提交未知',
      'sourceCheck.verified': '预期来源提交已核验',
      sourcePublicOnly: '普通更新使用已核验的公共 npm 来源，支持时公共镜像需明确确认；归档身份、来源迁移和更新确认分别核验。',
      sourceVerification: '来源提交核验',
      stage: '最后执行环节',
      'stage.enable': '宿主加载',
      'stage.install': '包安装',
      'stage.remove': '移除',
      staging: '正在准备目标文件',
      stagingDetail: '替换前准备并核验目标与记录的旧版归档。准备期间当前任务继续，之后才执行确认的任务政策。',
      stale: '准备时的版本已变化或确认已过期，请刷新后重新核对。',
      startTime: '进程启动时间',
      'state.active': '宿主条目活跃',
      'state.inactive': '未活跃',
      'state.missing': '包不可用',
      'state.partial': '部分活跃',
      'state.unknown': '未知',
      status: '状态',
      'status.available': '可更新',
      'status.blocked': '已阻止',
      'status.error': '检查失败',
      'status.failed': '失败',
      'status.handed-off': '宿主交接',
      'status.migrated': '来源已迁移',
      'status.not-checked': '尚未检查',
      'status.preparing': '准备中',
      'status.recovery-required': '需要恢复',
      'status.restart-required': '需重启宿主',
      'status.restored': '已恢复',
      'status.restoring': '恢复中',
      'status.skipped': '已跳过',
      'status.unknown': '未知',
      'status.up-to-date': '已是最新',
      'status.updated': '已更新',
      'status.updating': '更新中',
      'status.waiting': '等待中',
      'step.cancelling-active': '正在请求停止当前智能体任务',
      'step.checking': '检查兼容性',
      'step.installing': '安装目标版本',
      'step.preparing': '准备目标文件',
      'step.removing': '停止 / 移除旧版',
      'step.restoring': '恢复旧版',
      'step.stopping-current-tasks': '按你明确同意的政策停止当前智能体任务',
      'step.updating': '更新目标',
      'step.verifying': '验证宿主加载',
      'step.waiting-for-idle': '等待安全空闲',
      steps: '已观察步骤',
      stopConsent: '我明确同意停止当前配置所有运行中的智能体任务并清除排队输入。我已保存工作，已经完成的操作不能撤销。',
      stopPolicy: '替换前停止当前智能体任务',
      stopPolicyHelp: '仅请求停止点击确认时正在运行的智能体任务、清除它们的排队输入，并等待已开始的工作结束；之后新启动的任务只等待，不会停止。不会杀掉外部终端或独立 Worker。',
      taskPolicy: '更新前任务处理',
      time: '时间',
      timeout: '读取超过时限，请重试检查；这不代表更新失败。',
      'timing.commitMs': '确认后的任务阶段',
      'timing.executionMs': '安装、加载与核验',
      'timing.planningMs': '准备更新方案',
      'timing.prepareMs': '安装前最终检查',
      'timing.scanMs': '兼容性扫描',
      'timing.totalMs': '确认后总耗时',
      'timing.waitMs': '等待智能体任务结束',
      timings: '各阶段耗时（毫秒）',
      title: '插件在线更新',
      to: '目标版本',
      toCommit: '目标提交',
      transportFailed: '无法连接宿主或未返回有效结果，不能据此推断更新结果。',
      uncheckedHint: '请先检查更新，再选择插件。',
      unionGenerationSafety: '此插件在运行中的宿主里卸载再安装会复用旧依赖的加载状态，因此不能直接热替换。更新器会在 DSH 保持打开时，把已核验的完整依赖放进全新路径安装。原始代码不改，但安装来源会变为更新器管理的本地归档，不再是 npm 安装，宿主内置 Versions 资格不保留。插件会短暂卸载，恢复也可能失败。',
      unionGenerationSource: '更新器本地依赖代际 · 已核验原始 npm 字节',
      unionRuntimeVerification: '实际运行的完整依赖代际',
      'unionSource.failed': '本地代际来源未核验',
      'unionSource.unknown': '本地代际来源未知',
      'unionSource.verified': '本地代际来源已核验；内置 Versions 资格不保留',
      unionSourceVerification: '完整依赖代际的本地来源核验',
      unknown: '未知',
      unknownHelp: '没有完整诊断可以确定原因，未知结果不会标为已更新。',
      unknownOperation: '记录中的结果未知，请先核对安装状态，不要直接重试。',
      'update.available': '可准备确认，执行前仍需核验',
      'update.blocked': '条件不满足',
      'update.no-update': '无可选新版',
      'update.not-checked': '尚未检查',
      'update.preflight-passed': '安装包预检通过，可继续确认',
      updateSelected: '一键更新所选',
      'version.available': '发现较新的兼容正式版',
      'version.error': '版本检查失败',
      'version.no-compatible-version': '已发现新版，但没有可选的正式版更新候选',
      'version.not-checked': '尚未检查',
      'version.skipped': '不参与在线版本检查',
      'version.unknown': '未能确定是否存在兼容新版',
      'version.up-to-date': '当前查询源未发现较新的正式版本',
      versionCheck: '版本检查',
      waitPolicy: '等待当前任务自然结束（默认）',
      waitPolicyHelp: '不取消当前智能体任务；其驱动空闲后，替换期间暂缓新正式步骤。',
      waiting: '等待当前任务自然结束',
      waitingDetail: '协调已有智能体驱动，替换期间暂缓新正式步骤；不冻结智能体创建、提示／工具组装、维护操作或独立 Worker。',
    };
    const githubReasonAliases = {
      'self-github-tree-mode-unsupported': 'self-github-tree-unsupported', 'self-github-tree-path-unsupported': 'self-github-tree-unsupported',
      'self-github-tree-size-unsupported': 'self-github-tree-unsupported', 'self-github-tree-invalid': 'self-github-tree-unsupported',
      'self-github-tree-parent-invalid': 'self-github-tree-unsupported', 'self-github-pack-control-unsupported': 'self-github-pack-policy-unsupported',
      'self-github-files-policy-unsupported': 'self-github-pack-policy-unsupported', 'self-github-lock-policy-unsupported': 'self-github-pack-policy-unsupported',
      'self-github-pack-controls-changed': 'self-github-pack-policy-unsupported', 'self-github-tree-hash-mismatch': 'self-github-object-mismatch',
      'self-github-blob-hash-mismatch': 'self-github-object-mismatch', 'self-github-commit-mismatch': 'self-github-object-mismatch',
      'self-github-response-origin-unsupported': 'self-github-object-mismatch', 'self-github-response-unavailable': 'self-github-network'
    };
    for (const [reason, alias] of Object.entries(githubReasonAliases)) { EN['reason.' + reason] = EN['reason.' + alias]; ZH['reason.' + reason] = ZH['reason.' + alias]; }
    const CSS = `
.pud-page{height:100%;box-sizing:border-box;overflow:auto;position:relative;padding:28px clamp(18px,4vw,48px) 48px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-family:inherit;font-size:13px;line-height:1.55}.pud-wrap{max-width:1120px;margin:0 auto}.pud-header,.pud-toolbar,.pud-inline{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.pud-header{justify-content:space-between;align-items:flex-start;margin-bottom:20px}.pud-header h1{font-size:22px;line-height:1.4;font-weight:600;margin:0}.pud-muted{color:var(--dsw-alias-label-secondary)}.pud-subtitle{margin:6px 0 0;max-width:780px}.pud-meta{display:flex;gap:16px;flex-wrap:wrap;margin:10px 0 0;font-size:12px}.pud-card{padding:18px;border:1px solid var(--dsw-alias-border-l3);border-radius:12px;background:var(--dsw-alias-bg-layer-1);margin:16px 0;min-width:0}.pud-card h2{font-size:15px;font-weight:600;margin:0 0 12px}.pud-card h3{font-size:13px;font-weight:600;margin:14px 0 7px}.pud-btn{min-height:34px;display:inline-flex;align-items:center;justify-content:center;padding:7px 12px;gap:7px;border:1px solid var(--dsw-alias-border-l3);border-radius:7px;background:var(--dsw-alias-button-elevated-fill);color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;transition:background-color .16s,color .16s}.pud-btn-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border-color:var(--dsw-alias-button-primary-fill)}.pud-btn:disabled{opacity:1;cursor:not-allowed;background:var(--dsw-alias-button-primary-dimmed);color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l3)}.pud-btn[aria-busy=true]{cursor:progress}.pud-btn:focus-visible,.pud-record summary:focus-visible,.pud-check:focus-visible,.pud-json:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}.pud-btn-compact{padding:4px 8px;min-height:28px;font-size:12px}
.pud-note{padding:12px 14px;border:1px solid var(--dsw-alias-border-l3);border-radius:8px;background:var(--dsw-alias-card-fill);margin:12px 0;overflow-wrap:anywhere}.pud-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}.pud-warning{border-color:var(--dsw-alias-state-warn-primary)}.pud-status{display:inline-flex;align-items:center;padding:2px 8px;border-radius:5px;border:1px solid var(--dsw-alias-border-l3);font-size:12px;background:var(--dsw-alias-bg-module-platform);white-space:nowrap}.pud-status[data-state=active],.pud-status[data-state=applied],.pud-status[data-state=updated],.pud-status[data-state=restored],.pud-status[data-state=verified],.pud-status[data-state=up-to-date]{color:var(--dsw-alias-state-success-primary)}.pud-status[data-state=failed],.pud-status[data-state=error],.pud-status[data-state=missing]{color:var(--dsw-alias-state-error-primary)}.pud-status[data-state=blocked],.pud-status[data-state=recovery-required],.pud-status[data-state=unknown],.pud-status[data-state=restart-required],.pud-status[data-state=waiting]{color:var(--dsw-alias-state-warn-label)}.pud-definition{display:grid;grid-template-columns:auto minmax(0,1fr);gap:7px 14px;margin:0}.pud-definition dt{color:var(--dsw-alias-label-secondary)}.pud-definition dd{margin:0;overflow-wrap:anywhere}.pud-break{overflow-wrap:anywhere;word-break:break-word}.pud-list{margin:7px 0;padding-left:22px}.pud-table-wrap{overflow:auto;max-height:460px}.pud-table{border-collapse:collapse;width:100%;font:inherit;font-size:12px;min-width:620px}.pud-table th,.pud-table td{text-align:left;padding:10px 9px;border-bottom:1px solid var(--dsw-alias-border-l2);vertical-align:top}.pud-table th{color:var(--dsw-alias-label-secondary);font-weight:500;white-space:nowrap;background:var(--dsw-alias-bg-layer-1);position:sticky;top:0;z-index:1}.pud-table td:first-child{width:28px}.pud-table .pud-package-cell{min-width:170px;max-width:300px}.pud-table tr[data-open=true]{background:var(--dsw-alias-interactive-bg-hover-solid)}.pud-check{accent-color:var(--dsw-alias-state-business-primary);width:16px;height:16px;cursor:pointer;margin:3px 0;flex:none}.pud-check:disabled{cursor:not-allowed}.pud-json{background:var(--dsw-alias-bg-module-platform);border-radius:7px;padding:12px;max-height:300px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-family:ui-monospace,monospace;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);margin:10px 0 0}.pud-record{padding:12px 0;border-top:1px solid var(--dsw-alias-border-l2)}.pud-record summary{cursor:pointer;display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:28px}.pud-record-heading{font-weight:500}.pud-small{font-size:12px}.pud-footer{justify-content:space-between;margin-top:14px}.pud-detail-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.pud-detail-head h2{margin:0}.pud-spinner{display:inline-block;width:12px;height:12px;border:2px solid var(--dsw-alias-border-l3);border-top-color:var(--dsw-alias-label-secondary);border-radius:50%;animation:pud-spin 1s linear infinite}@keyframes pud-spin{to{transform:rotate(360deg)}}
.pud-dialog{padding:22px;border:1px solid var(--dsw-alias-border-l3);border-radius:14px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;width:620px;max-width:calc(100vw - 40px);max-height:calc(100vh - 48px);overflow:auto;box-sizing:border-box}.pud-dialog::backdrop{background:var(--dsw-alias-bg-mask-3)}.pud-dialog h2{font-size:17px;line-height:1.4;margin:0 0 12px}.pud-dialog-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:18px}.pud-ack{display:flex;gap:10px;align-items:flex-start;margin-top:16px;cursor:pointer}.pud-dialog-list{max-height:210px;overflow:auto;margin:12px 0;padding:0;list-style:none}.pud-dialog-list li{padding:9px 0;border-bottom:1px solid var(--dsw-alias-border-l2)}
.pud-spinner{width:13px;height:13px;box-sizing:border-box;flex:none;display:inline-block;border:2px solid currentColor;border-inline-end-color:var(--dsw-alias-bg-skeleton);border-radius:50%;animation:pud-spin .8s linear infinite}@keyframes pud-spin{to{transform:rotate(360deg)}}.pud-progress{padding:12px 14px;margin:12px 0;border:1px solid var(--dsw-alias-border-l3);border-radius:8px;background:var(--dsw-alias-card-fill)}.pud-progress-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:8px;font-size:12px}.pud-progress-track{height:6px;border-radius:3px;background:var(--dsw-alias-bg-skeleton);overflow:hidden}.pud-progress-bar{height:100%;border-radius:3px;background:var(--dsw-alias-state-business-primary);transition:width .3s ease}.pud-policy{margin:14px 0;padding:14px;border:1px solid var(--dsw-alias-border-l3);border-radius:9px;display:grid;gap:12px}.pud-policy legend{padding:0 5px;font-weight:600}.pud-policy-choice{display:flex;align-items:flex-start;gap:9px;cursor:pointer}.pud-policy-choice input{margin-top:4px;accent-color:var(--dsw-alias-state-business-primary)}.pud-policy-choice small{display:block;margin-top:3px;color:var(--dsw-alias-label-secondary)}.pud-stop-confirm{border-color:var(--dsw-alias-state-error-primary)}.pud-impact{color:var(--dsw-alias-state-warn-label)}
/* Use the available panel width rather than the window width: the Host sidebar can narrow it. */
.pud-input{display:block;width:100%;max-width:340px;margin-top:4px;padding:7px 9px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l3);border-radius:7px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit}
.pud-input:disabled{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2)}
.pud-notice{color:var(--dsw-alias-state-success-primary)}
.pud-feedback{margin:12px 0 0}.pud-feedback a{color:var(--dsw-alias-state-business-primary)}
.pud-table-region{container-type:inline-size;min-width:0}
.pud-footer + .pud-table-region{margin-top:10px}
.pud-table-region .pud-table{min-width:0;table-layout:fixed}
.pud-table-region th,.pud-table-region td{white-space:normal;overflow-wrap:anywhere}
.pud-table-region td:first-child{width:auto}
.pud-table-region .pud-package-cell{min-width:0;max-width:none}
.pud-table-region .pud-status{max-width:100%;box-sizing:border-box;white-space:normal;display:inline-block;overflow-wrap:anywhere}
.pud-table-region .pud-definition{grid-template-columns:minmax(0,1fr);gap:2px}
.pud-table-region .pud-definition dd:not(:last-child){margin-bottom:6px}
.pud-list-table th:nth-child(1){width:3.4em}
.pud-list-table th:nth-child(3),.pud-list-table th:nth-child(4){width:13%}
.pud-list-table th:nth-child(5){width:20%}
.pud-list-table th:nth-child(6){width:17%}
.pud-results-table th:nth-child(2),.pud-results-table th:nth-child(3){width:9%}
.pud-results-table th:nth-child(4){width:14%}
.pud-results-table th:nth-child(5){width:27%}
.pud-results-table th:nth-child(6){width:18%}
.pud-results-table .pud-result-row td{border-bottom:0}
.pud-results-table .pud-result-details td{padding-top:0}

.pud-result-details pre,.pud-report-view pre{max-width:100%;box-sizing:border-box;overflow:auto}
.pud-cell-label{display:none}
@container (max-width:720px){
  .pud-table-region .pud-table{display:block}
  .pud-table-region thead{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  .pud-table-region tbody{display:block}
  .pud-table-region tbody tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 12px;padding:12px 0;border-bottom:1px solid var(--dsw-alias-border-l2)}
  .pud-table-region tbody td,.pud-table-region tbody td:first-child{display:block;min-width:0;width:auto;padding:0;border-bottom:0}
  .pud-table-region tbody td.pud-full-cell{grid-column:1/-1}
  .pud-list-table tbody tr{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
  .pud-list-table td:first-child{grid-column:1;grid-row:1;justify-self:start}
  .pud-list-table td.pud-package-cell{grid-column:1/-1;grid-row:1;margin-inline-start:34px}
  .pud-cell-label{display:block;color:var(--dsw-alias-label-secondary);margin-bottom:2px;font-size:11px}
  .pud-table-region .pud-result-row{padding-bottom:8px}
  .pud-table-region .pud-result-details{padding-top:8px}
  .pud-table-region .pud-btn{max-width:100%;text-align:start}
}
@media(hover:hover){.pud-btn:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover-solid)}.pud-btn-primary:not(:disabled):hover{background:var(--dsw-alias-button-primary-hover)}}@media(max-width:680px){.pud-page{padding-top:22px}.pud-toolbar{width:100%}.pud-card{padding:14px}.pud-definition{grid-template-columns:1fr;gap:2px}.pud-definition dd{margin-bottom:9px}.pud-dialog-actions{flex-wrap:wrap}.pud-dialog-actions .pud-btn{flex:1}.pud-footer{align-items:flex-start}}@media(pointer:coarse){.pud-btn{min-height:40px}.pud-check{width:19px;height:19px}}@media(prefers-reduced-motion:reduce){.pud-spinner{animation:none}.pud-btn{transition:none}}
`;
    const array = value => Array.isArray(value) ? value : [];
    const string = value => typeof value === 'string' ? value : '';
    const valueOf = (value, fallback) => typeof value === 'string' || typeof value === 'number' ? value : fallback;
    const jsonOf = value => JSON.stringify(value, null, 2) ?? '{}';
    const localText = (t, key, fallback) => {
      const translated = t(key); return typeof translated === 'string' && translated.trim().length > 0 && translated !== key && translated !== NS + '.' + key ? translated : fallback;
    };
    const operationIdOf = busy => string(busy?.id) || string(busy?.operationId);
    const terminalPhase = phase => phase === 'finished' || phase === 'unknown' || phase === 'interrupted';
    const stepText = (step, t) => {
      const raw = string(step?.step); const prefix = ['preparing', 'updating', 'installing', 'restoring', 'verifying'].find(name => raw.startsWith(name + '-'));
      return prefix ? localText(t, 'step.' + prefix, prefix) + ' · ' + raw.slice(prefix.length + 1) : localText(t, 'step.' + raw, raw || t('unknown'));
    };
    const hasVersionStates = item => !!item && (Object.hasOwn(item, 'versionStatus') || Object.hasOwn(item, 'updateStatus'));
    const versionStates = item => {
      if (hasVersionStates(item)) return {
        version: ['available', 'up-to-date', 'no-compatible-version', 'unknown', 'error', 'not-checked', 'skipped'].includes(item.versionStatus) ? item.versionStatus : 'unknown',
        update: ['available', 'blocked', 'no-update', 'not-checked'].includes(item.updateStatus) ? item.updateStatus : 'blocked',
      };
      const version = item?.status === 'not-checked' ? 'not-checked' : item?.status === 'error' ? 'error'
        : string(item?.latestVersion) ? 'available' : item?.status === 'up-to-date' ? 'up-to-date' : 'unknown';
      return { version, update: item?.status === 'not-checked' ? 'not-checked' : item?.status === 'available' && item?.canUpdate === true ? 'available'
        : item?.status === 'blocked' || array(item?.reasons).length ? 'blocked' : 'no-update' };
    };
    // One short sentence per row: the main list answers "can this be updated?" without
    // requiring the reader to parse the full evidence block.
    // No lane schedules a second update for the next start: a structural archive is
    // installed over the running one, and anything the Host defers is finished by the
    // restart handoff (`snapshot.restart`).
    const restartUpdateCandidate = () => false;
    const restartUpdateStatus = value => value && ['queued', 'running', 'finished', 'unknown'].includes(value.phase)
      && (value.phase === 'unknown' || ['id', 'name', 'from', 'to'].every(key => !!string(value[key]))) ? value : null;
    const waitingRestartUpdate = status => ['queued', 'running', 'unknown'].includes(status?.phase) || ['restart-required', 'unknown'].includes(status?.outcome);
    const isRestartJob = snapshot => snapshot?.busy?.package === '(restart)';
    const quickStatus = item => {
      if (item?.restartPhase === 'queued') return 'restart-update-queued';
      if (item?.restartPhase === 'running') return 'restart-update-running';
      if (item?.status === 'recovery-required') return 'recovery-required';
      if (item?.preflightError) return 'preflight-failed';
      const states = versionStates(item), reasons = array(item?.reasons);
      if (states.version === 'not-checked') return 'not-checked';
      if (states.version === 'skipped') return item?.sourceKind === 'local' ? 'local-source' : 'not-in-scan';
      if (states.version === 'error') return 'check-failed';
      if (states.update === 'available') return 'available';
      if (item?.manualUpdate?.status === 'verified') return 'manual-update-verified';
      if (restartUpdateCandidate(item)) return 'restart-update-candidate';
      if (item?.manualUpdate?.status === 'candidate') return 'manual-update-candidate';
      if (states.version === 'no-compatible-version') return 'no-compatible';
      if (states.version === 'up-to-date') return 'up-to-date';
      if (reasons.includes('dependency-runtime-reload-unverified')) return 'no-online-replacement';
      if (reasons.some(reason => ['host-dependency', 'host-runtime-dependencies', 'native-or-shared-runtime', 'core-service-takeover'].includes(reason))) return 'unavailable';
      if (reasons.some(reason => ['restart-required', 'dependency-runtime-reload-unverified', 'unmanaged-plugin'].includes(reason))) return 'needs-restart';
      if (reasons.some(reason => ['wsl-declaration-review-required', 'wsl-structure-changed', 'wsl-foreign-preset-module', 'peer-graph-change', 'dependency-graph-changed', 'declaration-changed'].includes(reason))) return 'unavailable';
      if ((item?.sourceKind && item.sourceKind !== 'registry') || reasons.includes('registry-updates-only')) return 'local-source';
      if (reasons.includes('no-compatible-stable-version')) return 'no-compatible';
      return 'unavailable';
    };
    const quickStatusText = (item, t) => localText(t, 'quick.' + quickStatus(item), t('unknown'));
    const eligible = item => item?.canUpdate === true && !!string(item.latestVersion) && (hasVersionStates(item)
      ? item.versionStatus === 'available' && item.updateStatus === 'available' : item.status === 'available');
    const initialVersionItem = item => ({ ...item, canUpdate: false, latestVersion: null, latestPublishedVersion: null,
      versionStatus: 'not-checked', updateStatus: 'not-checked', status: 'not-checked',
      ...(item?.name === 'dsh-plugin-update-doctor' ? { mode: 'host-self-update', reasons: array(item.reasons).filter(reason => reason !== 'self-update-blocked') } : {}) });
    const safeQueryOrigin = value => {
      if (!string(value) || value.length > 512) return '';
      try {
        const url = new URL(value);
        return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/' ? url.origin : '';
      } catch { return ''; }
    };
    const versionDisplay = item => {
      const { version } = versionStates(item);
      if (version === 'not-checked') return { value: '', label: 'notChecked' };
      if (version === 'skipped') return { value: '', label: 'skippedVersion' };
      if (version === 'up-to-date') return { value: string(item?.version), label: 'installedVersionShown' };
      if (string(item?.latestVersion) && version === 'available') return { value: item.latestVersion, label: 'compatibleVersionShown' };
      if (string(item?.latestPublishedVersion)) return { value: item.latestPublishedVersion, label: 'publishedVersionShown', note: version === 'no-compatible-version' ? 'notCompatibleCandidate' : 'candidateUnconfirmed' };
      return { value: '', label: version === 'error' ? 'version.error' : 'unknown' };
    };
    const recoveryEligible = item => item?.canRestore === true && !!string(item.restoreVersion) && !!string(item.recoveryId);
    const isSelf = operation => operation === 'host-self-update';
    const isRestore = operation => operation === 'batch-restore';
    const isMigration = operation => operation === 'source-migration';
    const migrationEligible = item => item?.canMigrate === true && item.name !== 'dsh-plugin-update-doctor' && item.name !== 'dsh-plugin-wsl-env';
    const mirrorAcknowledgementRequired = plan => plan?.mirrorRiskRequiresAcknowledgement === true || array(plan?.items).some(item => item?.mirrorRiskRequiresAcknowledgement === true || item?.publicMirror === true || item?.publicFallback === true || item?.sourceMode === 'public-mirror' || item?.sourceMode === 'public-fallback' || safeQueryOrigin(item?.registry) === 'https://registry.npmmirror.com');
    const operationResultTitle = operation => isMigration(operation) ? 'migrationResults' : isRestore(operation) ? 'restoreResults' : 'batchResults';
    const resultStatus = item => item?.installMode === 'registry-migration' && item.status === 'updated' ? 'migrated' : string(item?.status) || 'unknown';
    const mirrorPlanRows = plan => {
      const value = plan?.hostRegistryPlan ?? array(plan?.items).find(item => item?.hostRegistryPlan)?.hostRegistryPlan;
      if (!value || typeof value !== 'object') return [];
      const rows = [
        { label: 'mirrorPlanPrimary', origin: safeQueryOrigin(value.registry ?? value.resolved) },
        { label: 'mirrorPlanResolved', origin: safeQueryOrigin(value.resolved) },
        ...array(value.fallbackRegistries).slice(0, 8).map(origin => ({ label: 'mirrorPlanFallback', origin: safeQueryOrigin(origin) })),
      ];
      return rows;
    };
    const mirrorPlanEvidence = plan => {
      const rows = mirrorPlanRows(plan);
      const observation = plan?.hostRegistryTransport ?? array(plan?.items).find(item => item?.hostRegistryTransport)?.hostRegistryTransport;
      return { rows, complete: rows.length > 0, fallbackLabel: observation?.fallbackConfigured === true ? 'mirrorFallbackConfigured' : observation?.fallbackConfigured === false ? 'mirrorFallbackNotConfigured' : 'mirrorFallbackUnknown' };
    };
    const informationWarnings = item => array(item?.infoWarnings).filter(value => typeof value === 'string').slice(0, 12);
    const highImpactWarning = item => item?.highImpact === true || array(item?.reasons).includes('high-impact');
    const installedSourceLabel = item => item?.doctorArchive === true ? 'archiveSourceIdentity' : 'source.' + string(item?.sourceKind);
    // DSH's plugins.detail.section subject.pkg omits `source`; when `source` is absent,
    // allow installed third-party profile bundles and let verifiedDetailRecord() verify doctorArchive.
    const detailSubjectCandidate = subject => {
      if (subject?.kind !== 'bundle' || subject.pkg?.installed !== true) return false;
      if (subject.pkg.name === 'dsh-plugin-wsl-env') return true;
      if (subject.pkg.name === 'dsh-plugin-update-doctor') return false;
      if (typeof subject.pkg.source === 'string') return subject.pkg.source.startsWith('file:');
      return subject.pkg.official !== true && subject.pkg.availability !== 'installation';
    };
    const verifiedDetailRecord = (subject, snapshot) => {
      if (!detailSubjectCandidate(subject)) return null;
      const record = array(snapshot?.bundles).find(item => item?.name === subject.pkg.name && item?.installed === true && item.version === subject.pkg.version);
      return record?.doctorArchive === true ? record : null;
    };
    const boundedText = (value, limit = 12000) => string(value).slice(-limit);
    const boundedLogs = value => array(value).slice(-60).map(chunk => ({ name: boundedText(chunk?.name, 200), stream: boundedText(chunk?.stream, 16), text: boundedText(chunk?.text, 1000) }));
    const request = async (action, params = {}, method = 'GET', signal, timeoutMs = 45000) => {
      const controller = new AbortController(); const abort = () => controller.abort();
      if (signal?.aborted) controller.abort(); else signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(abort, timeoutMs);
      try {
        const response = await fetch(API + (method === 'GET' ? '?' + new URLSearchParams({ action, ...params }) : ''), {
          method, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
          ...(method === 'POST' ? { headers: { 'content-type': 'application/json', 'x-dsh-plugin-update-doctor': 'panel-v1' }, body: JSON.stringify({ action, ...params }) } : {}),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || body === null) {
          const error = new Error('Host request failed'); error.code = string(body?.code) || 'transport'; error.safeDiagnostic = string(body?.error); throw error;
        }
        return body;
      } catch (error) {
        if (signal?.aborted) throw error;
        if (error?.name === 'AbortError') { const issue = new Error('Read deadline'); issue.code = 'timeout'; throw issue; }
        throw error;
      } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
    };
    function DoctorIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M12 3 20 6v6c0 5-3 8-8 10-5-2-8-5-8-10V6l8-3Z' }), h('path', { d: 'M8 12a4 4 0 0 1 6.7-3L16 10m0-3v3h-3M16 14a4 4 0 0 1-6.7 3L8 16m0 3v-3h3' }));
    }
    function Badge({ value, prefix = 'status', t }) {
      const text = localText(t, prefix + '.' + (string(value) || 'unknown'), t('unknown'));
      return h('span', { className: 'pud-status', 'data-state': value }, text);
    }
    function VersionState({ item, t }) {
      const states = versionStates(item), origin = safeQueryOrigin(item?.registry);
      const github = item?.sourceKind === 'git' && item?.mode === 'host-self-update';
      return h('div', { className: 'pud-small pud-break', 'data-testid': 'pud-version-state' },
        h('p', { style: { margin: '0 0 5px' }, 'data-version-status': states.version },
          h('strong', null, t('versionCheck') + ': '), h('span', { className: states.version === 'error' ? 'pud-error' : states.version === 'unknown' ? 'pud-muted' : '' }, localText(t, 'version.' + states.version, t('unknown')))),
        h('p', { style: { margin: 0 }, 'data-update-status': states.update },
          h('strong', null, t('onlineUpdate') + ': '), h('span', { className: states.update === 'blocked' ? 'pud-impact' : '' }, states.update === 'blocked' && item?.packagePreflight?.status === 'failed' ? localText(t, 'reason.' + string(item.packagePreflight.code), t('update.blocked'))
            : states.update === 'available' && item?.packagePreflight?.status === 'passed' ? t('update.preflight-passed') : localText(t, 'update.' + states.update, t('unknown')))),
        states.version !== 'not-checked' && states.version !== 'skipped' ? h('p', { className: 'pud-muted pud-small pud-break', style: { margin: '5px 0 0' }, 'data-testid': 'pud-query-source' },
          t('querySource') + ': ', github ? t('queryGithubSource') : origin || t('querySourceUnknown'), ' · ', t('querySourceScope')) : null,
        item?.status === 'recovery-required' ? h(Badge, { value: 'recovery-required', t }) : null);
    }
    function InformationWarnings({ item, t }) {
      const warnings = informationWarnings(item);
      return warnings.length ? h('ul', { className: 'pud-list pud-muted pud-small', 'data-testid': 'pud-information-warnings' },
        ...warnings.map((warning, i) => h('li', { key: i }, localText(t, 'info.' + warning, warning)))) : null;
    }
    function VersionValue({ item, t }) {
      const shown = versionDisplay(item);
      return h('div', { className: 'pud-break', 'data-testid': 'pud-version-value' },
        shown.value ? h('span', null, shown.value) : t(shown.label),
        shown.value ? h('p', { className: 'pud-muted pud-small', style: { margin: '4px 0 0' } }, t(shown.label)) : null,
        shown.note ? h('p', { className: 'pud-muted pud-small', style: { margin: '4px 0 0' } }, t(shown.note)) : null);
    }
    function SourceDetails({ value, t, label = 'detail' }) {
      const raw = jsonOf(value), preview = raw.length > 24000 ? raw.slice(0, 24000) : raw;
      const [copied, setCopied] = useState(false), [error, setError] = useState('');
      useEffect(() => { setCopied(false); setError(''); }, [value]);
      return h('div', null, h('div', { className: 'pud-inline' }, label ? h('span', { className: 'pud-muted pud-small' }, t(label)) : null,
        h('button', { type: 'button', className: 'pud-btn pud-btn-compact', onClick: async () => { try { await navigator.clipboard.writeText(jsonOf(value)); setCopied(true); setError(''); } catch { setError(t('copyFailed')); } } }, t(copied ? 'copied' : 'copy'))),
        error ? h('p', { className: 'pud-error', role: 'alert' }, error) : null,
        raw.length > preview.length ? h('p', { className: 'pud-muted pud-small' }, t('detailTruncated')) : null,
        h('pre', { className: 'pud-json', tabIndex: 0 }, preview));
    }
    function ManualUpdateSteps({ guide, t }) {
       const [copyState, setCopyState] = useState('');
       const sourceNotice = guide.source === 'derived-archive' ? t('manualSourceChange') : '';
       const command = key => guide.setup + '\n' + guide[key];
       const copy = async key => {
         try { await navigator.clipboard.writeText(command(key)); setCopyState(key); }
         catch { setCopyState('failed'); }
       };
       const commandBlock = (key, label) => h('div', null,
         h('pre', { className: 'pud-json', tabIndex: 0, 'aria-label': t(label) }, command(key)),
         h('button', { type: 'button', className: 'pud-btn pud-btn-compact', onClick: () => copy(key) }, t(key === 'install' ? 'manualCopyInstall' : 'manualCopyRollback')),
         h('span', { role: 'status', className: 'pud-muted' }, copyState === key ? ' ' + t('copied') : copyState === 'failed' ? ' ' + t('copyFailed') : ''));
       return h('details', { open: true, className: 'pud-small pud-break', 'data-testid': 'pud-manual-update-steps' },
         h('summary', { 'aria-label': t('manualSteps') + ' · ' + guide.name }, t('manualSteps')),
         h('p', null, t('manualReadOnly')),
         sourceNotice ? h('p', { className: 'pud-impact' }, sourceNotice) : null,
         h('p', null, t('manualSave')),
         h('ol', { className: 'pud-list' },
           h('li', null, t('manualQuit')),
           h('li', null, t('manualInstall'), commandBlock('install', 'manualTarget')),
           h('li', null, t('manualVerify')),
           h('li', null, t('manualRollback'), commandBlock('rollback', 'manualRestore'))),
         h('p', { className: 'pud-muted' }, t('manualStop')),
         h('details', null, h('summary', null, t('manualArchiveHashes')), h('pre', { className: 'pud-json', tabIndex: 0 }, guide.from + ': ' + guide.previousSha256 + '\n' + guide.to + ': ' + guide.targetSha256)));
    }
    function RestartUpdateDialog({ plan, t, locale, onCancel, onConfirm }) {
      const dialog = useRef(null), cancel = useRef(null);
      const [expired, setExpired] = useState(() => !(Date.parse(plan.expiresAt) > Date.now()));
      useEffect(() => {
        const previous = document.activeElement, node = dialog.current;
        if (node && !node.open) node.showModal();
        cancel.current?.focus();
        const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(plan.expiresAt) - Date.now()));
        return () => { clearTimeout(timer); if (node?.open) node.close(); if (previous?.isConnected) previous.focus?.(); };
      }, [plan.expiresAt]);
      return h('dialog', { ref: dialog, className: 'pud-dialog', 'data-testid': 'pud-restart-update-dialog',
        'aria-labelledby': 'pud-restart-update-title', 'aria-describedby': 'pud-restart-update-help',
        onCancel: event => { event.preventDefault(); onCancel(); } },
      h('h2', { id: 'pud-restart-update-title' }, t('restartUpdateTitle')),
      h('p', { className: 'pud-break' }, h('strong', null, plan.name), ' · ', plan.from, ' → ', plan.to),
      h('p', { id: 'pud-restart-update-help' }, t('restartUpdateImpact')),
      h('p', { className: 'pud-muted' }, t('restartUpdateSteps')),
      h('p', { className: 'pud-muted pud-small' }, t('expires') + ': ', dateText(plan.expiresAt, locale, t)),
      expired ? h('p', { className: 'pud-error', role: 'alert' }, t('expired')) : null,
      h('div', { className: 'pud-dialog-actions' },
        h('button', { ref: cancel, type: 'button', className: 'pud-btn', onClick: onCancel }, t('cancel')),
        h('button', { type: 'button', className: 'pud-btn pud-btn-primary', disabled: expired, onClick: onConfirm,
          'data-testid': 'pud-restart-update-confirm' }, t('restartUpdateConfirm'))));
    }
    function RestartUpdateNotice({ status, t, locale, onCancel, disabled, pollLost }) {
      const labels = { applied: 'restartUpdateApplied', cancelled: 'restartUpdateCancelled', failed: 'restartUpdateFailed',
        'rolled-back': 'restartUpdateRolledBack', 'restart-required': 'restartUpdateNeedsRestart' };
      const queued = status.phase === 'queued', running = status.phase === 'running';
      const label = queued ? 'restartUpdateQueued' : running ? 'restartUpdateRunning' : status.phase === 'unknown' ? 'restartUpdateUnknown'
        : Object.hasOwn(labels, status.outcome) ? labels[status.outcome] : 'restartUpdateUnknown';
      const warning = (!queued && !running && status.outcome !== 'applied' && status.outcome !== 'cancelled') || pollLost;
      return h('section', { className: 'pud-note pud-break' + (warning ? ' pud-warning' : ''),
        'aria-label': t('restartUpdateAction'), 'data-testid': 'pud-restart-update', 'data-phase': status.phase },
      h('div', { role: 'status' }, h('strong', null, t(label)),
        status.name ? h('span', { className: 'pud-muted pud-small' }, ' · ', status.name, ' ', status.from, ' → ', status.to) : null,
        queued ? h('p', { className: 'pud-small' }, t('restartUpdateSteps')) : null,
        queued ? h('p', { className: 'pud-muted pud-small' }, t('restartUpdateDeadline') + ': ', dateText(status.expiresAt, locale, t)) : null,
        status.reason && status.reason !== 'union-restart-cancelled' ? h('p', { className: 'pud-muted pud-small' },
          localText(t, 'reason.' + string(status.reason), string(status.reason))) : null,
        pollLost ? h('p', { className: 'pud-muted pud-small' }, t('restartUpdatePollLost')) : null),
      queued ? h('button', { type: 'button', className: 'pud-btn pud-btn-compact', disabled,
        'data-testid': 'pud-restart-update-cancel', onClick: onCancel }, t('restartUpdateCancelQueue')) : null);
    }
    function DetailArchiveCheck({ subject, t, openPanel }) {
      const [item, setItem] = useState(null), [pending, setPending] = useState(false), [notice, setNotice] = useState('');
      const current = useRef(null), mounted = useRef(true);
      useEffect(() => { mounted.current = true; setItem(null); setNotice(''); setPending(false); return () => { mounted.current = false; current.current?.abort(); }; }, [subject.pkg.name, subject.pkg.version]);
      const check = async () => {
        if (pending) return;
        current.current?.abort();
        const controller = new AbortController(); current.current = controller; setPending(true); setNotice(''); setItem(null);
        const acceptsResult = () => mounted.current && current.current === controller && !controller.signal.aborted;
        try {
          const snapshot = await request('list', {}, 'GET', controller.signal, 45000);
          controller.signal.throwIfAborted();
          const record = verifiedDetailRecord(subject, snapshot);
          if (!record) { if (acceptsResult()) setNotice('detailDoctorUnmanaged'); return; }
          const answer = await request('scan', {}, 'GET', controller.signal, 180000);
          const checked = array(answer?.items).find(row => row?.name === record.name && row.version === record.version);
          if (!checked) throw new Error('No matching version result');
          if (acceptsResult()) setItem(checked);
        } catch (error) { if (acceptsResult()) setNotice('requestFailed'); }
        finally { const active = acceptsResult(); if (current.current === controller) current.current = null; if (active) setPending(false); }
      };
      return h('section', { className: 'pud-card', 'data-testid': 'pud-official-archive-check' }, h('style', null, CSS),
        h('h2', null, t('detailDoctorTitle')), h('p', { className: 'pud-muted pud-small' }, t('detailDoctorHelp')),
        h('p', { className: 'pud-muted pud-small' }, t('detailDoctorReadOnly')),
        h('div', { className: 'pud-inline' }, h('button', { type: 'button', className: 'pud-btn', disabled: pending, 'aria-busy': pending, onClick: () => { void check(); }, 'data-testid': 'pud-detail-doctor-check' }, t(pending ? 'scanning' : 'detailDoctorProbe')),
          typeof openPanel === 'function' ? h('button', { type: 'button', className: 'pud-btn', onClick: openPanel, 'data-testid': 'pud-detail-doctor-open' }, t('detailDoctorOpen')) : null),
        item ? h('div', { className: 'pud-note' }, h(VersionValue, { item, t }), h(VersionState, { item, t }),
          array(item.reasons).length ? h('ul', { className: 'pud-list' }, ...item.reasons.map((reason, i) => h('li', { key: i }, localText(t, 'reason.' + string(reason), string(reason) || t('unknown'))))) : null,
          h(InformationWarnings, { item, t })) : null,
        notice ? h('p', { className: notice === 'requestFailed' ? 'pud-error' : 'pud-muted', role: 'status' }, t(notice)) : null,
        h('p', { className: 'pud-muted pud-small' }, t('detailDoctorManual')));
    }
    function Finding({ finding, t }) {
      if (!finding) return null;
      const code = string(finding.code) || 'unknown';
      const help = code === 'activation-failed' ? 'activationHelp' : code.includes('conflict') || code === 'permission-failed' ? 'conflictHelp' : code === 'restart-required' ? 'restartHelp' : code === 'active' ? 'activeHelp' : 'unknownHelp';
      return h('div', { className: 'pud-note' + (code.includes('failed') || code.includes('conflict') || code === 'restart-required' ? ' pud-warning' : '') },
        h('strong', null, localText(t, 'class.' + code, t('unknown'))), h('p', { className: 'pud-muted', style: { margin: '6px 0 0' } }, t(help)),
        h('details', { className: 'pud-small', style: { marginTop: 8 } }, h('summary', null, t('detail')), h('p', { className: 'pud-break' }, string(finding.detail)),
          array(finding.nextSteps).length ? h('ul', { className: 'pud-list' }, ...finding.nextSteps.map((step, i) => h('li', { key: i }, string(step)))) : null));
    }
    function dateText(value, locale, t) {
      const date = new Date(value); if (!Number.isFinite(date.valueOf())) return t('noValue');
      try { return date.toLocaleString(string(locale) || 'en'); } catch { return date.toLocaleString('en'); }
    }
    /** Observed wall time for one plugin in a batch; the value comes from the Host record. */
    function durationText(milliseconds) {
      const value = Number(milliseconds);
      if (!Number.isFinite(value) || value <= 0) return null;
      return value < 10_000 ? (value / 1000).toFixed(1) + ' s' : Math.round(value / 1000) + ' s';
    }
    function CommitDetails({ value, t }) {
      if (!value || value.sourceKind !== 'git') return null;
      return h('div', { className: 'pud-note pud-small', 'data-testid': 'pud-github-commits' },
        h('strong', null, t('githubHead')), h('p', { className: 'pud-muted' }, t('githubHeadHelp')),
        h('dl', { className: 'pud-definition' },
          h('dt', null, t('githubRepository')), h('dd', null, string(value.repository)),
          h('dt', null, t('fromCommit')), h('dd', null, string(value.fromCommit ?? value.currentCommit) || t('noValue')),
          h('dt', null, t('toCommit')), h('dd', null, string(value.toCommit ?? value.latestCommit) || t('noValue'))));
    }
    function Verification({ verification, t }) {
      const pack = verification?.package, host = verification?.host;
      return h('dl', { className: 'pud-definition pud-small' },
        h('dt', null, t('packageVerification')), h('dd', null, h(Badge, { value: string(pack?.status) || 'unknown', prefix: 'package', t }), pack?.version ? h('span', null, ' · ', pack.version) : null),
        h('dt', null, t('hostVerification')), h('dd', null, h(Badge, { value: string(host?.status) || 'unknown', prefix: 'host', t }),
          typeof host?.activeRows === 'number' && typeof host?.totalRows === 'number' ? h('span', null, ' · ', host.activeRows + ' / ' + host.totalRows) : null),
        verification?.source ? h(React.Fragment, null, h('dt', null, t(verification.source.expectedKind==='derived-local-union-generation'?'unionSourceVerification':verification.source.expectedKind === 'registry' || verification.source.kind === 'registry' ? 'registrySourceVerification' : 'sourceVerification')), h('dd', null, h(Badge, { value: string(verification.source.status) || 'unknown', prefix: verification.source.expectedKind==='derived-local-union-generation'?'unionSource':verification.source.expectedKind === 'registry' || verification.source.kind === 'registry' ? 'registryCheck' : 'sourceCheck', t }))) : null,
         verification?.runtime ? h(React.Fragment,null,h('dt',null,t('unionRuntimeVerification')),h('dd',null,h(Badge,{value:string(verification.runtime.status)||'unknown',prefix:'runtime',t}))) : null);
    }
    function ClientSync({ state, retryClient, t }) {
      const failures = array(state?.failures), [retrying, setRetrying] = useState(false), [retryError, setRetryError] = useState('');
      const known = !!state && typeof state.syncing === 'boolean' && Array.isArray(state.failures);
      const status = !known ? 'clientSyncUnknown' : state.syncing || retrying ? 'clientSyncing' : failures.length ? 'clientSyncFailed' : 'clientSyncIdle';
      const affected = failures.slice(0, 6).map(failure => string(failure.id)).filter(Boolean);
      const registrationFailed = failures.some(failure => /loaded without registering/i.test(string(failure.message)));
      return h('section', { className: 'pud-card', 'data-testid': 'pud-client-sync', 'aria-live': 'polite' },
        h('h2', null, t('clientSync')), h('p', { className: failures.length || retryError ? 'pud-warning' : '' }, t(status)),
        affected.length ? h('p', { className: 'pud-break', 'data-testid': 'pud-client-sync-affected' }, affected.join(' · ')) : null,
        h('p', { className: 'pud-muted pud-small' }, t(registrationFailed ? 'clientSyncRefreshFirst' : failures.length ? 'clientSyncRetryHelp' : 'clientSyncHelp')),
        failures.length ? h('details', null, h('summary', null, t('detail') + ' (' + failures.length + ')'),
          h('ul', { className: 'pud-list' }, ...failures.slice(0, 20).map((failure, i) => h('li', { key: string(failure.id) || i }, string(failure.id), ' · ', boundedText(failure.message, 2000))))) : null,
        retryError ? h('p', { className: 'pud-error', role: 'alert' }, retryError) : null,
        failures.length || retryError ? h('button', { type: 'button', className: 'pud-btn', disabled: retrying || state?.syncing || typeof retryClient !== 'function', 'data-testid': 'pud-retry-client', onClick: async () => {
          setRetrying(true); setRetryError('');
          try { await retryClient(); } catch { setRetryError(t('requestFailed')); } finally { setRetrying(false); }
        } }, t('clientSyncRetry')) : null);
    }
    const proxyCodeText = (t, code) => code ? localText(t, 'proxy.code.' + code, code) : '';
    /** Local proxy preference for this updater's own downloads, plus a two-leg connectivity check. */
    function ProxyPanel({ t, read, busy }) {
      const [settings, setSettings] = useState(null), [enabled, setEnabled] = useState(false), [address, setAddress] = useState('');
      const [pending, setPending] = useState(''), [notice, setNotice] = useState(null), [result, setResult] = useState(null);
      useEffect(() => {
        let alive = true;
        read('proxy').then(answer => { if (!alive) return; setSettings(answer); setEnabled(answer?.enabled === true); setAddress(string(answer?.url)); })
          .catch(issue => { if (alive) setNotice({ kind: 'failed', code: string(issue?.code) || 'operation-error' }); });
        return () => { alive = false; };
      }, [read]);
      const save = async () => {
        setPending('save'); setNotice(null);
        try {
          const answer = await read('save-proxy', { enabled, url: address }, 'POST');
          setSettings(answer); setEnabled(answer?.enabled === true); setAddress(string(answer?.url)); setNotice({ kind: 'saved' });
        } catch (issue) { setNotice({ kind: 'failed', code: string(issue?.code) || 'operation-error' }); }
        finally { setPending(''); }
      };
      const test = async () => {
        setPending('test'); setNotice(null);
        try { setResult(await read('test-proxy', { enabled, url: address }, 'POST', 45000)); setNotice({ kind: 'tested' }); }
        catch (issue) { setNotice({ kind: 'failed', code: string(issue?.code) || 'operation-error' }); }
        finally { setPending(''); }
      };
      const leg = (label, value) => h('div', { className: 'pud-small' },
        h('strong', null, t(label) + ': '), value?.status === 'ok' ? t('proxyOk') : value?.status === 'skipped' ? t('proxySkipped') : t('proxyFailed'),
        Number.isSafeInteger(value?.ms) ? h('span', { className: 'pud-muted' }, ' · ' + t('proxyMs') + ' ' + value.ms + ' ms') : null,
        Number.isInteger(value?.statusCode) ? h('span', { className: 'pud-muted' }, ' · HTTP ' + value.statusCode) : null,
        value?.status === 'failed' && value.code ? h('span', { className: 'pud-muted pud-break' }, ' · ' + proxyCodeText(t, value.code)) : null);
      return h('section', { 'data-testid': 'pud-proxy', 'aria-live': 'polite' },
        h('h2', null, t('proxyTitle')),
        h('p', { className: 'pud-muted pud-small' }, t('proxyHint')),
        h('p', { className: 'pud-muted pud-small' }, t('proxyLocalOnly')),
        h('label', { className: 'pud-policy-choice' }, h('input', { type: 'checkbox', className: 'pud-check', checked: enabled, disabled: busy || !!pending,
          'data-testid': 'pud-proxy-enabled', onChange: event => setEnabled(event.target.checked === true) }), h('span', null, t('proxyEnable'))),
        h('label', { className: 'pud-small', style: { display: 'block', margin: '8px 0' } }, t('proxyAddress'),
          h('input', { type: 'text', className: 'pud-input', value: address, disabled: busy || !!pending, spellCheck: false,
            placeholder: 'http://127.0.0.1:7890', 'aria-label': t('proxyAddress'), 'data-testid': 'pud-proxy-url',
            onChange: event => setAddress(event.target.value) })),
        h('div', { className: 'pud-inline' },
          h('button', { type: 'button', className: 'pud-btn', disabled: busy || !!pending, 'data-testid': 'pud-proxy-save', onClick: () => save() }, t('proxySave')),
          h('button', { type: 'button', className: 'pud-btn', disabled: busy || !!pending, 'data-testid': 'pud-proxy-test', onClick: () => test() },
            pending === 'test' ? h('span', { className: 'pud-spinner', 'aria-hidden': true }) : null, t(pending === 'test' ? 'proxyTesting' : 'proxyTest'))),
        notice?.kind === 'saved' ? h('p', { className: 'pud-notice pud-small', role: 'status', 'data-testid': 'pud-proxy-notice' }, t('proxySaved')) : null,
        notice?.kind === 'failed' ? h('p', { className: 'pud-error pud-small', role: 'alert', 'data-testid': 'pud-proxy-notice' }, proxyCodeText(t, notice.code) || t('requestFailed')) : null,
        result ? h('div', { className: 'pud-note pud-small', 'data-testid': 'pud-proxy-result' },
          h('strong', null, t('proxyTestResult')),
          leg('proxyDirect', result.direct), leg('proxyViaProxy', result.viaProxy),
          string(result.proxy) ? h('p', { className: 'pud-muted pud-small' }, t('proxyAddress') + ': ' + string(result.proxy)) : h('p', { className: 'pud-muted pud-small' }, t('proxySkipped'))) : null,
        settings?.warning ? h('p', { className: 'pud-warning pud-small', role: 'status' }, t('proxySettingsWarning')) : null);
    }
    const cellLabel = (key, t) => h('span', { className: 'pud-cell-label', 'aria-hidden': true }, t(key));
    /** Split one plugin's work into our checks, the Host's own install, and our verification after it. */
    const phaseText = (item, t) => [['phaseVerifyBefore', item?.verifyBeforeMs], ['phaseHost', item?.hostMs], ['phaseVerifyAfter', item?.verifyAfterMs]]
      .filter(([, value]) => Number.isSafeInteger(value) && value >= 0)
      .map(([key, value]) => t(key) + ' ' + value + ' ms').join(' · ');
    function BatchSummary({ record, t }) {
      const outcome = string(record?.outcome);
      const label = outcome === 'cancelled' ? 'batchCancelled' : record?.failurePhase === 'preflight' ? 'batchPreflightFailed'
        : outcome === 'applied' ? 'batchApplied' : outcome === 'restart-required' ? 'batchRestart'
          : outcome === 'failed' ? 'batchFailed' : 'unknownOperation';
      const code = string(record?.errorCode), diagnostic = boundedText(record?.error, 400);
      const reason = code ? localText(t, 'reason.' + code, diagnostic || code) : diagnostic;
      return h('div', { role: 'status', className: 'pud-note' + (outcome === 'applied' || outcome === 'cancelled' ? '' : ' pud-warning'), 'data-testid': 'pud-batch-outcome' },
        h('strong', null, t(label)), outcome !== 'cancelled' && reason ? h('div', { className: 'pud-small pud-break' }, reason) : null);
    }
    const reportTargetKey = (name, id) => `${id ?? ''}:${name ?? ''}`;
    function ReportButton({ name, id, onReport, reportNotice, t, all = false, testId }) {
      const state = reportNotice?.target === reportTargetKey(name, id) ? reportNotice.state : '';
      return h('button', { type: 'button', className: 'pud-btn' + (all ? '' : ' pud-btn-compact'), disabled: state === 'loading',
        'aria-busy': state === 'loading', 'data-testid': testId ?? (all ? 'pud-copy-report-all' : 'pud-copy-report'), title: t('reportHint'),
        onClick: () => onReport(name, id) },
        t(state === 'loading' ? 'reportLoading' : state === 'copied' ? 'copied' : state === 'unavailable' ? 'reportUnavailable' : all ? 'copyReportAll' : 'copyReport'));
    }
    function BatchTable({ items, t, onRestore, busy = false, recoveries, onReport, operationId, reportNotice }) {
      const [expanded, setExpanded] = useState('');
      const rows = array(items).flatMap((item, i) => {
        const recovery = recoveries?.get(item.name);
        const canRecover = recoveryEligible(recovery) && !!string(item.recoveryId) && item.recoveryId === recovery.recoveryId;
        const key = string(item.name) || String(i), open = expanded === key;
        const code = string(item.result?.error?.code) || string(item.diagnostic);
        const diagnostic = boundedText(item.result?.error?.diagnostic, 400);
        const reason = code ? localText(t, 'reason.' + code, diagnostic || code) : diagnostic;
        const row = h('tr', { key, role: 'row', className: 'pud-result-row' },
          h('td', { role: 'cell', className: 'pud-break pud-package-cell pud-full-cell' }, h('strong', null, valueOf(item.name, t('noValue')))),
          h('td', { role: 'cell' }, cellLabel('from', t), valueOf(item.from, t('noValue'))),
          h('td', { role: 'cell' }, cellLabel('to', t), valueOf(item.to, t('noValue'))),
          h('td', { role: 'cell', className: 'pud-full-cell' }, cellLabel('status', t), h(Badge, { value: resultStatus(item), t }),
            durationText(item.ms) ? h('div', { className: 'pud-muted pud-small', 'data-testid': 'pud-item-duration' }, durationText(item.ms)) : null,
            reason && ['failed', 'unknown', 'skipped'].includes(item.status) ? h('div', { className: 'pud-small pud-break', 'data-testid': 'pud-item-reason' }, reason) : null),
          h('td', { role: 'cell', className: 'pud-full-cell' }, item.restoreKind === 'restart-required-removal' ? h('p', { className: 'pud-warning pud-small', 'data-testid': 'pud-restart-rollback' }, t('restartRollback')) : null,
            item.verification ? h(Verification, { verification: item.verification, t }) : null,
            item.restore ? h('div', { className: 'pud-note pud-small' }, t('recoveryOutcome'), ' · ', h(Badge, { value: string(item.restore.application) || 'unknown', prefix: 'outcome', t }), item.restoreVerification ? h(Verification, { verification: item.restoreVerification, t }) : null) : null),
          h('td', { role: 'cell', className: 'pud-full-cell' }, h('div', { className: 'pud-inline' },
            canRecover && typeof onRestore === 'function' ? h('button', { type: 'button', className: 'pud-btn pud-btn-compact', disabled: busy, onClick: () => onRestore(item.name), 'data-testid': 'pud-item-restore' }, t('restore')) : null,
            typeof onReport === 'function' && ['failed', 'unknown', 'restart-required'].includes(string(item.status))
              ? h(ReportButton, { name: item.name, id: operationId, onReport, reportNotice, t }) : null,
            h('button', { type: 'button', className: 'pud-btn pud-btn-compact', 'aria-expanded': open, 'data-testid': 'pud-result-detail-toggle', onClick: () => setExpanded(current => current === key ? '' : key) }, t('showResultDetails')))));
        return open ? [row, h('tr', { key: key + ':details', role: 'row', className: 'pud-result-details' },
          h('td', { colSpan: 6, role: 'cell', className: 'pud-full-cell' },
            phaseText(item, t) ? h('p', { className: 'pud-muted pud-small', 'data-testid': 'pud-item-phases' }, phaseText(item, t)) : null,
            h(SourceDetails, { value: item, t, label: 'itemRawDetail' })))] : [row];
      });
      const head = h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' },
        ...['package', 'from', 'to', 'status', 'packageVerification', 'resultDetails'].map(key => h('th', { key, scope: 'col', role: 'columnheader' }, key === 'packageVerification' ? t(key) + ' / ' + t('hostVerification') : t(key)))));
      return h('div', { className: 'pud-table-region' },
        h('table', { role: 'table', className: 'pud-table pud-results-table' }, head, h('tbody', { role: 'rowgroup' }, ...rows)));
    }
    function TimingDetails({ value, t }) {
      const timings = value?.timings;
      const keys = ['scanMs', 'planningMs', 'prepareMs', 'waitMs', 'executionMs', 'commitMs', 'totalMs'];
      const rows = keys.filter(key => Number.isSafeInteger(timings?.[key]) && timings[key] >= 0).flatMap(key => [
        h('dt', { key: key + ':label' }, t('timing.' + key)), h('dd', { key: key + ':value' }, String(timings[key]))]);
      return rows.length ? h('section', { className: 'pud-small', 'data-testid': 'pud-operation-timings' },
        h('strong', null, t('timings')), h('dl', { className: 'pud-definition' }, ...rows)) : null;
    }
    function Record({ record, t, locale, onRestore, busy, recoveries, onReport, reportNotice }) {
      const result = record?.result ?? record?.event ?? {}; const items = array(record?.items); const outcome = string(result.application) || string(record?.outcome) || 'unknown';
      return h('details', { className: 'pud-record' }, h('summary', null,
        h('span', { className: 'pud-record-heading pud-break' }, valueOf(record?.package ?? record?.target, items.length ? t(operationResultTitle(record?.operation)) + ' · ' + items.length : t('noValue'))),
        h(Badge, { value: outcome, prefix: 'outcome', t }), h('span', { className: 'pud-muted pud-small' }, dateText(record?.finishedAt ?? record?.time ?? record?.startedAt, locale, t))),
        h('p', { className: 'pud-muted pud-small' }, t(record?.origin === 'official-event' ? 'officialHistory' : 'ownHistory')),
        h(TimingDetails, { value: record, t }),
        items.length ? h(BatchTable, { items, t, onRestore, busy, recoveries, onReport, reportNotice, operationId: record?.batchId ?? record?.id }) : h('dl', { className: 'pud-definition pud-small' },
          h('dt', null, t('stage')), h('dd', null, result.stage ? localText(t, 'stage.' + result.stage, result.stage) : t('noValue')),
          h('dt', null, t('from')), h('dd', null, valueOf(record?.from, t('noValue'))), h('dt', null, t('to')), h('dd', null, valueOf(record?.to, t('noValue')))),
        record?.update?.restore ? h('p', { className: 'pud-inline' }, t('recoveryOutcome'), h(Badge, { value: record.update.restore.application, prefix: 'outcome', t })) : null,
        h(Finding, { finding: record?.classification, t }), h(SourceDetails, { value: record, t }));
    }
    function ConfirmDialog({ plan, t, locale, onCancel, onConfirm }) {
      const restoring = isRestore(plan.operation), selfUpdating = isSelf(plan.operation), migrating = isMigration(plan.operation);
      const githubUpdating = selfUpdating && array(plan.items).some(item => item.sourceKind === 'git');
      const publicMirror = mirrorAcknowledgementRequired(plan);
      const publicFallback = selfUpdating && array(plan.items).some(item => item.sourceMode === 'public-fallback');
      const unionGeneration=array(plan.items).some(item=>item.installMode==='union-generation');
      const ref = useRef(null), cancel = useRef(null); const [now, setNow] = useState(Date.now());
      const [taskPolicy, setTaskPolicy] = useState('wait-for-idle');
      useEffect(() => {
        const previous = document.activeElement, dialog = ref.current;
        if (dialog && !dialog.open) dialog.showModal(); cancel.current?.focus();
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => { clearInterval(timer); if (dialog?.open) dialog.close(); if (previous?.isConnected && typeof previous.focus === 'function') previous.focus(); };
      }, []);
      const expired = !Number.isFinite(Date.parse(plan.expiresAt)) || now >= Date.parse(plan.expiresAt);
      const reviewItems = array(plan.items).map((item, i) => h('li', { key: string(item.name) || i },
        h('strong', { className: 'pud-break' }, item.name),
        h('div', { className: 'pud-muted' }, valueOf(item.from, t('noValue')), ' → ', valueOf(item.to, t('noValue'))),
        selfUpdating ? h(CommitDetails, { value: item, t }) : null,
        highImpactWarning(item) ? h('p', { className: 'pud-impact pud-small' }, t('highImpact')) : null,
        item.dependencyClosure ? h('p', { className: 'pud-muted pud-small', 'data-testid': 'pud-dependency-closure-plan' },
          t('dependencyClosureHint').replace('{packages}', String(item.dependencyClosure.packages)).replace('{size}', (Math.max(1, item.dependencyClosure.bytes) / 1048576).toFixed(1) + ' MB')) : null,
        h(InformationWarnings, { item, t })));
      const warningDetails = array(plan.warnings).length ? h('details', { className: 'pud-small' },
        h('summary', null, t('detail')), h('ul', { className: 'pud-list' }, ...plan.warnings.map((text, i) => h('li', { key: i }, string(text))))) : null;
      return h('dialog', {
        ref, className: 'pud-dialog', 'aria-labelledby': 'pud-confirm-title', 'aria-describedby': 'pud-confirm-impact',
        onCancel: event => { event.preventDefault(); onCancel(); },
        onKeyDown: event => {
          if (event.key !== 'Tab') return;
          const controls = [...ref.current.querySelectorAll('button:not(:disabled),input:not(:disabled),summary,a[href],select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')].filter(element => element.offsetParent !== null);
          const first = controls[0], last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        },
      },
      h('h2', { id: 'pud-confirm-title' }, selfUpdating ? t('confirmSelfTitle') : migrating ? t('confirmMigrationTitle') : t(restoring ? 'confirmRestoreTitle' : 'confirmTitle')),
      h('p', { id: 'pud-confirm-impact', className: 'pud-muted' }, selfUpdating ? t('confirmSelfImpact') : migrating ? t('confirmMigrationImpact') : t(restoring ? 'confirmRestoreImpact' : 'confirmImpact')),
      h('p', { className: 'pud-muted pud-small' }, t('profile') + ': ', valueOf(plan.profile, t('noValue')), ' · ', t('expires') + ': ', dateText(plan.expiresAt, locale, t)),
      h('ul', { className: 'pud-dialog-list', 'aria-label': t(operationResultTitle(plan.operation)) }, ...reviewItems),
      migrating ? h('div', { className: 'pud-note', 'data-testid': 'pud-migration-safety' }, h('p', null, t('migrationSafety'))) : null,
      publicMirror ? h('div', { className: 'pud-note pud-warning', 'data-testid': 'pud-public-mirror-safety' },
        h('p', { className: 'pud-small' }, t(publicFallback ? 'publicFallbackSafety' : 'mirrorSafety')),
        mirrorPlanEvidence(plan).complete ? h(React.Fragment, null,
          h('strong', null, t('mirrorRegistryPlan')),
          h('dl', { className: 'pud-definition pud-small' }, ...mirrorPlanEvidence(plan).rows.map((row, i) => h(React.Fragment, { key: i }, h('dt', null, t(row.label)), h('dd', null, row.origin || t('querySourceUnknown')))))) : h(React.Fragment, null,
          h('p', { className: 'pud-muted pud-small', 'data-testid': 'pud-mirror-plan-unavailable' }, t('mirrorPlanUnavailable')),
          h('p', { className: 'pud-muted pud-small' }, t(mirrorPlanEvidence(plan).fallbackLabel))),
        h('ul', { className: 'pud-list pud-small' }, ...array(plan.items).filter(item => item?.publicMirror || item?.publicFallback || item?.sourceMode === 'public-mirror' || item?.sourceMode === 'public-fallback' || safeQueryOrigin(item?.registry) === 'https://registry.npmmirror.com').map((item, i) => h('li', { key: i }, string(item.name), ' · ', safeQueryOrigin(item.registry) || t('querySourceUnknown'))))) : null,
      githubUpdating ? h('p', { className: 'pud-note pud-warning', 'data-testid': 'pud-github-safety' }, t('githubConfirmSafety')) : null,
      h('fieldset', { className: 'pud-policy' }, h('legend', null, t('taskPolicy')),
        h('label', { className: 'pud-policy-choice' }, h('input', { type: 'radio', name: 'pud-task-policy', value: 'wait-for-idle', checked: taskPolicy === 'wait-for-idle', onChange: () => { setTaskPolicy('wait-for-idle'); } }),
          h('span', null, t('waitPolicy'), h('small', null, t(selfUpdating ? 'selfGateHelp' : 'waitPolicyHelp')))),
        h('label', { className: 'pud-policy-choice' }, h('input', { type: 'radio', name: 'pud-task-policy', value: 'cancel-active', checked: taskPolicy === 'cancel-active', disabled: !array(plan.taskPolicies).includes('cancel-active'), onChange: () => { setTaskPolicy('cancel-active'); } }),
          h('span', null, t('stopPolicy'), h('small', null, t('stopPolicyHelp'))))),
      !selfUpdating && array(plan.items).some(item=>item.installMode==='registry-spec') ? h('p',{className:'pud-note pud-warning','data-testid':'pud-registry-handoff-safety'},t('registryHandoffSafety')) : null,
unionGeneration ? h('div', { className: 'pud-note', 'data-testid': 'pud-union-generation-safety' }, h('p', null, t('unionGenerationSafety'))) : null,
      warningDetails,
       h(TimingDetails, { value: plan, t }),
      expired ? h('p', { className: 'pud-error', role: 'alert' }, t('expired')) : null,
      h('div', { className: 'pud-dialog-actions' },
        h('button', { ref: cancel, type: 'button', className: 'pud-btn', onClick: onCancel }, t('cancel')),
        h('button', { type: 'button', className: 'pud-btn pud-btn-primary', disabled: expired || !array(plan.items).length, onClick: () => onConfirm({ taskPolicy, ...(taskPolicy === 'cancel-active' ? { confirmCancel: true } : {}), ...(publicMirror ? { confirmPublicMirror: true } : {}), ...(unionGeneration ? { confirmUnionGeneration: true } : {}), ...(migrating ? { confirmMigration: true } : {}) }) }, selfUpdating ? t(taskPolicy === 'cancel-active' ? 'selfStop' : 'selfWait') : migrating ? t(taskPolicy === 'cancel-active' ? 'confirmMigrationStop' : 'confirmMigrationWait') : t(restoring ? taskPolicy === 'cancel-active' ? 'confirmRestoreStop' : 'confirmRestoreWait' : taskPolicy === 'cancel-active' ? 'confirmStop' : 'confirmWait'))));
    }
    class PanelBoundary extends React.Component {
      constructor(props) { super(props); this.state = { failed: false }; }
      static getDerivedStateFromError() { return { failed: true }; }
      render() { return this.state.failed ? h('div', { className: 'pud-note pud-error', role: 'alert' }, this.props.message) : this.props.children; }
    }
    const selectLocale = snapshot => snapshot.active;
    const selectClientSync = snapshot => snapshot;
    function DoctorPanel({ t, useLocale, useClientSync, retryClient }) {
      const locale = useLocale(selectLocale);
      const clientSync = useClientSync(selectClientSync);
      const [snapshot, setSnapshot] = useState(null), [scanResult, setScanResult] = useState(null), [checked, setChecked] = useState(new Set());
      const [openName, setOpenName] = useState(''), [diagnosis, setDiagnosis] = useState(null), [locks, setLocks] = useState(null);
      const [pending, setPending] = useState(''), [error, setError] = useState(null), [plan, setPlan] = useState(null);
      const [operationId, setOperationId] = useState(''), [operation, setOperation] = useState(null), [pollNotice, setPollNotice] = useState(''), [pollEpoch, setPollEpoch] = useState(0);
      const [reportNotice, setReportNotice] = useState(null);
      const [reportText, setReportText] = useState('');
      const [scanProgress, setScanProgress] = useState(null);
      const [selfOperationId, setSelfOperationId] = useState(''), [selfState, setSelfState] = useState(null);
      const [hasSeenSyncFailure, setHasSeenSyncFailure] = useState(false);
      const [manualGuide, setManualGuide] = useState(null);
      const [restartPlan, setRestartPlan] = useState(null), [restartPollLost, setRestartPollLost] = useState(false);
      const manualRegion = useRef(null), coldMutation = useRef(false);
      useEffect(() => { if (manualGuide) manualRegion.current?.focus(); }, [manualGuide]);
      const syncFailure = array(clientSync?.failures).length > 0;
      useEffect(() => { if (syncFailure) setHasSeenSyncFailure(true); }, [syncFailure]);
      const mounted = useRef(true), generation = useRef(0), requests = useRef(new Set()), openRef = useRef(openName); openRef.current = openName;
      useEffect(() => { mounted.current = true; return () => { mounted.current = false; for (const controller of requests.current) controller.abort(); }; }, []);
      const errorInfo = issue => ({ code: string(issue?.code), diagnostic: string(issue?.safeDiagnostic) });
      const read = useCallback(async (action, params = {}, method = 'GET', timeout) => {
        const controller = new AbortController(); requests.current.add(controller);
        try { return await request(action, params, method, controller.signal, timeout); } finally { requests.current.delete(controller); }
      }, []);
      const reportRequest = useRef(0), reportPreview = useRef(null);
      useEffect(() => { if (reportNotice?.state === 'failed') reportPreview.current?.focus(); }, [reportNotice]);
      const copyReport = useCallback(async (name, id) => {
        const revision = ++reportRequest.current;
        const isCurrent = () => mounted.current && revision === reportRequest.current;
        const target = reportTargetKey(name, id);
        const notice = state => { if (isCurrent()) setReportNotice({ target, state }); };
        setReportText(''); notice('loading');
        let report;
        try { report = await read('report', { ...(name ? { name } : {}), ...(id ? { id } : {}) }); }
        catch { notice('unavailable'); return; }
        if (!isCurrent()) return;
        const lastError = !id && (!name || name === openRef.current) && (error?.code || error?.diagnostic) ? { code: error.code || null, diagnostic: error.diagnostic || null } : null;
        const text = JSON.stringify(lastError ? { ...report, client: { lastError } } : report, null, 2);
        setReportText(text);
        try { await navigator.clipboard.writeText(text); notice('copied'); }
        catch { notice('failed'); }
      }, [read, error]);
      const restartRevision = useRef(0), scheduledHere = useRef('');
      const updateRestartSnapshot = useCallback(value => {
        restartRevision.current += 1;
        setSnapshot(current => ({ ...(current ?? {}), unionRestart: value }));
      }, []);
      const resetUpdateSelection = useCallback(() => {
        setScanResult(null); setManualGuide(null); setChecked(new Set()); setPlan(null); setRestartPlan(null); setOpenName('');
      }, []);
      const load = useCallback(async () => {
        const revision = restartRevision.current;
        const answer = await read('list'); if (!mounted.current) return;
        setSnapshot(current => revision === restartRevision.current ? answer : { ...answer, unionRestart: current?.unionRestart });
        setManualGuide(null); setSelfState(answer.selfUpdate ?? null);
        if (answer.selfUpdate?.id && ['waiting', 'handed-off'].includes(answer.selfUpdate.phase)) setSelfOperationId(answer.selfUpdate.id);
        const id = isRestartJob(answer) ? '' : operationIdOf(answer.busy);
        if (id) { setOperationId(id); setPollNotice(''); }
      }, [read]);
      useEffect(() => { setPending('list'); load().catch(issue => { if (mounted.current) setError(errorInfo(issue)); }).finally(() => { if (mounted.current) setPending(''); }); }, [load]);
      const initialItems = array(snapshot?.items).length ? snapshot.items : array(snapshot?.bundles);
      const currentItems = new Map(initialItems.map(item => [item.name, item]));
      const scannedItems = scanResult ? array(scanResult.items).map(item => {
        const current = currentItems.get(item.name);
        return { ...item, ...(current ? Object.fromEntries(['canRestore', 'restoreVersion', 'recoveryId', 'canMigrate', 'doctorArchive'].map(key => [key, Object.hasOwn(item, key) ? item[key] : current[key]])) : {}) };
      }) : [];
      const baseItems = scanResult ? [...scannedItems, ...initialItems.filter(item => recoveryEligible(item) && !scannedItems.some(scanned => scanned.name === item.name))
        .map(item => ({ ...initialVersionItem(item), status: 'recovery-required' }))] : initialItems.map(initialVersionItem);
      const byName = new Map(baseItems.map(item => [item.name, item]));
      const selected = baseItems.filter(item => checked.has(item.name) && eligible(item));
      const available = baseItems.filter(eligible);
      const normalAvailable = available.filter(item => item.mode !== 'host-self-update');
      const visibleBusy = isRestartJob(snapshot) ? null : snapshot?.busy;
      const currentPhase = operation?.phase ?? visibleBusy?.phase;
      const normalBusy = !!snapshot?.externalBusy || !!visibleBusy || !!operationId && !terminalPhase(operation?.phase);
      const selfPending = !!selfState?.attempt && !selfState.result || !!selfState?.warning && !selfState.result;
      // The queued-restart lane is gone; a deferred Host result is reported through
      // `snapshot.restart`, which never blocks a new batch on its own.
      const restartStatus = null;
      const restartBusy = false;
      const busy = normalBusy || selfPending;
      const restartId = restartStatus?.id, restartPhase = restartStatus?.phase, restartOutcome = restartStatus?.outcome;
      useEffect(() => {
        const running = restartPhase === 'running';
        const settling = restartOutcome === 'restart-required' || restartPhase === 'queued' && scheduledHere.current !== restartId;
        if (!restartId || (!running && !settling)) return;
        let alive = true, timer, failures = 0;
        const controller = new AbortController(), deadline = Date.now() + 15 * 60 * 1000;
        const poll = async () => {
          if (!alive) return;
          try {
            const revision = restartRevision.current;
            const answer = restartUpdateStatus(await request('union-restart', {}, 'GET', controller.signal, 20000));
            if (!alive || revision !== restartRevision.current) return;
            if (!answer || (answer.id !== restartId && answer.phase !== 'unknown')) throw new Error('Pending update status unavailable');
            failures = 0; setRestartPollLost(false);
            if (answer.phase !== restartPhase || answer.outcome !== restartOutcome || answer.id !== restartId) {
              updateRestartSnapshot(answer);
              if (answer.phase === 'finished' || answer.phase === 'unknown') {
                resetUpdateSelection(); await load().catch(() => {});
              }
              return;
            }
          } catch {
            if (!alive) return;
            if (!running || ++failures >= 3) { setRestartPollLost(true); return; }
          }
          if (!alive || !running) return;
          if (Date.now() >= deadline) setRestartPollLost(true);
          else timer = setTimeout(poll, 1500);
        };
        // List may beat startup recovery after relaunch; read once when queued or
        // awaiting verification after a second exit. Only running work polls.
        if (running) void poll();
        else timer = setTimeout(poll, 6000);
        return () => { alive = false; clearTimeout(timer); controller.abort(); };
      }, [restartId, restartPhase, restartOutcome, pollEpoch, updateRestartSnapshot, resetUpdateSelection, load]);
      useEffect(() => {
        const revision = ++generation.current; setDiagnosis(null); setLocks(null);
        if (!openName) return;
        setPending('diagnose'); setError(null);
        read('diagnose', { name: openName }).then(answer => { if (mounted.current && revision === generation.current) setDiagnosis(answer); })
          .catch(issue => { if (mounted.current && revision === generation.current) setError(errorInfo(issue)); })
          .finally(() => { if (mounted.current && revision === generation.current) setPending(''); });
      }, [openName, read]);
      useEffect(() => {
        if (!operationId) return;
        let alive = true, timer, failures = 0; const controller = new AbortController(), started = Date.now();
        const poll = async () => {
          if (!alive) return;
          if (Date.now() - started > 15 * 60 * 1000) { setPollNotice('pollLimit'); return; }
          try {
            const answer = await request('operation', { id: operationId }, 'GET', controller.signal, 20000);
            if (!alive) return; failures = 0; setOperation(answer); setPollNotice('');
            if (terminalPhase(answer.phase)) {
              setOperationId(''); setChecked(new Set()); setScanResult(null); setOpenName(''); await load();
              if (answer.phase !== 'finished') setPollNotice('unknownOperation');
              return;
            }
          } catch (issue) {
            if (!alive || controller.signal.aborted) return;
            if (++failures >= 3) { setPollNotice('pollLost'); return; }
          }
          if (alive) timer = setTimeout(poll, 1500);
        };
        void poll(); return () => { alive = false; clearTimeout(timer); controller.abort(); };
      }, [operationId, pollEpoch, load]);
      useEffect(() => {
        if (!selfOperationId) return;
        let alive = true, timer, failures = 0; const controller = new AbortController(), started = Date.now();
        const poll = async () => {
          if (Date.now() - started > 15 * 60 * 1000) { setSelfOperationId(''); setSelfState(current => ({ ...(current ?? {}), phase: 'unknown', warning: 'self-update-poll-limit' })); return; }
          try {
            const answer = await request('self-operation', { id: selfOperationId }, 'GET', controller.signal, 20000);
            if (!alive) return;
            setSelfState(answer); failures = 0;
            if (!answer || terminalPhase(answer.phase)) { setSelfOperationId(''); await load(); return; }
          } catch { if (!alive || controller.signal.aborted) return; if (++failures >= 3) { setSelfOperationId(''); setSelfState(current => ({ ...(current ?? {}), phase: 'unknown', warning: 'self-update-transport-lost' })); return; } }
          if (alive) timer = setTimeout(poll, 1500);
        };
        void poll(); return () => { alive = false; clearTimeout(timer); controller.abort(); };
      }, [selfOperationId, load]);
      const refresh = async () => {
        if (pending) return; setPending('list'); setError(null); setRestartPollLost(false); resetUpdateSelection(); setPollEpoch(value => value + 1);
        try { await load(); } catch (issue) { if (mounted.current) setError(errorInfo(issue)); } finally { if (mounted.current) setPending(''); }
      };
      const runRestartRequest = async (pendingState, action, params, onAnswer, timeout, reloadOnError = false) => {
        if (pending || coldMutation.current) return;
        coldMutation.current = true; setPending(pendingState); setError(null);
        try {
          const answer = await read(action, params, 'POST', timeout);
          if (mounted.current) await onAnswer(answer);
        } catch (issue) {
          if (mounted.current) { setError(errorInfo(issue)); if (reloadOnError) await load().catch(() => {}); }
        } finally { coldMutation.current = false; if (mounted.current) setPending(''); }
      };
      const reviewRestartUpdate = item => {
        if (busy || plan || restartPlan || !restartUpdateCandidate(item)) return;
        return runRestartRequest('prepare-union-restart', 'prepare-union-restart', { name: item.name, version: item.restartUpdate.to }, answer => {
          if (answer.name !== item.name || answer.from !== item.version || answer.to !== item.restartUpdate.to || !string(answer.ticket)
            || !(Date.parse(answer.expiresAt) > Date.now())) throw Object.assign(new Error(), { code: 'union-restart-selection-changed' });
          setManualGuide(null); setRestartPlan(answer);
        }, 420000);
      };
      const confirmRestartUpdate = () => {
        if (!restartPlan || busy || pending || coldMutation.current) return;
        const { ticket, name, from, to, expiresAt } = restartPlan;
        setRestartPlan(null);
        if (!(Date.parse(expiresAt) > Date.now())) { setError({ code: 'stale-confirmation' }); return; }
        return runRestartRequest('confirm-union-restart', 'confirm-union-restart', { ticket }, answer => {
          const status = restartUpdateStatus(answer);
          if (!status || status.name !== name || status.from !== from || status.to !== to || status.phase !== 'queued') {
            throw Object.assign(new Error(), { code: 'union-restart-record-invalid' });
          }
          scheduledHere.current = status.id;
          setManualGuide(null); setChecked(new Set()); setRestartPollLost(false); updateRestartSnapshot(status);
        }, 180000, true);
      };
      const cancelRestartUpdate = () => {
        if (restartStatus?.phase !== 'queued') return;
        return runRestartRequest('cancel-union-restart', 'cancel-union-restart', { id: restartStatus.id }, async answer => {
          const status = restartUpdateStatus(answer);
          if (!status || status.id !== restartStatus.id || status.phase !== 'finished' || status.outcome !== 'cancelled') {
            throw Object.assign(new Error(), { code: 'union-restart-not-queued' });
          }
          setRestartPollLost(false); updateRestartSnapshot(status); resetUpdateSelection(); await load().catch(() => {});
        }, 45000, true);
      };
      const scan = async () => {
        if (pending || busy) return; setPending('scan'); setError(null); setManualGuide(null); setChecked(new Set()); setPlan(null); setScanProgress({ phase: 'versions', done: 0, total: 0, current: null });
        const progressId = 'scan-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        let poll = null;
        poll = setInterval(async () => {
          try { const progress = await read('scan-progress', { id: progressId }, 'GET', 15000); if (mounted.current) setScanProgress(progress); } catch { /* transient polls do not abort the scan */ }
          if (!mounted.current) clearInterval(poll);
        }, 1200);
        try { const answer = await read('scan', { progressId }, 'GET', 300000); if (mounted.current) { setScanResult(answer); setSnapshot(current => ({ ...(current ?? {}), profile: answer.profile, runtimeVersion: answer.runtimeVersion })); } }
        catch (issue) { if (mounted.current) { setScanResult(null); setError(errorInfo(issue)); } }
        finally { clearInterval(poll); if (mounted.current) { setPending(''); setScanProgress(null); } }
      };
      const prepare = async () => {
        if (pending || busy || !selected.length) return; setPending('prepare'); setError(null);
        try {
          const selfSelected = selected.find(item => item.mode === 'host-self-update');
          if (selfSelected && selected.length !== 1) { setError({ code: 'self-update-separate-confirmation', diagnostic: t('selfHelp') }); return; }
          const answer = selfSelected
            ? await read('prepare-self-update', { version: selfSelected.latestVersion, ...(selfSelected.sourceKind === 'git' ? { commit: selfSelected.latestCommit } : {}) }, 'POST', 180000)
            : await read('prepare-batch', { items: selected.map(item => ({ name: item.name, version: item.latestVersion })) }, 'POST', 180000);
          if (!mounted.current) return;
          if (typeof answer.ticket === 'string' && !answer.blocked && array(answer.items).length) setPlan(answer);
          else setError({ code: 'state-changed', diagnostic: array(answer.reasons).join('; ') });
        } catch (issue) { if (mounted.current) setError(errorInfo(issue)); } finally { if (mounted.current) setPending(''); }
      };
      const prepareRestore = async name => {
        if (pending || busy || !string(name)) return;
        setPending('prepare-restore'); setError(null); setPlan(null);
        try {
          const answer = await read('prepare-restore', { name }, 'POST', 180000);
          if (!mounted.current) return;
          if (typeof answer.ticket === 'string' && !answer.blocked && isRestore(answer.operation) && array(answer.items).length === 1 && answer.items[0].name === name && string(answer.items[0].recoveryId)) setPlan(answer);
          else setError({ code: 'state-changed', diagnostic: array(answer.reasons).join('; ') });
        } catch (issue) { if (mounted.current) setError(errorInfo(issue)); } finally { if (mounted.current) setPending(''); }
      };
      const prepareMigration = async name => {
        const target = currentItems.get(name) ?? byName.get(name);
        if (pending || busy || checked.size || !migrationEligible(target)) return;
        setPending('prepare-migration'); setError(null); setPlan(null);
        try {
          const answer = await read('prepare-migration', { name }, 'POST', 180000);
          if (!mounted.current) return;
          if (typeof answer.ticket === 'string' && !answer.blocked && isMigration(answer.operation) && array(answer.items).length === 1 && answer.items[0].name === name && answer.items[0].from === answer.items[0].to && answer.items[0].installMode === 'registry-migration') setPlan(answer);
          else setError({ code: 'state-changed', diagnostic: array(answer.reasons).join('; ') });
        } catch (issue) { if (mounted.current) setError(errorInfo(issue)); } finally { if (mounted.current) setPending(''); }
      };
      const commit = async ({ taskPolicy = 'wait-for-idle', confirmCancel, confirmPublicMirror, confirmUnionGeneration, confirmMigration } = {}) => {
        if (!plan || pending) return; const ticket = plan.ticket; setPlan(null); setPending('commit'); setError(null); setOperation(null);
        try {
          const answer = await read('commit', { ticket, taskPolicy, ...(taskPolicy === 'cancel-active' && confirmCancel === true ? { confirmCancel: true } : {}), ...(mirrorAcknowledgementRequired(plan) && confirmPublicMirror === true ? { confirmPublicMirror: true } : {}), ...(array(plan.items).some(item=>item.installMode==='union-generation')&&confirmUnionGeneration===true?{confirmUnionGeneration:true}:{}), ...(isMigration(plan.operation)&&confirmMigration===true?{confirmMigration:true}:{}) }, 'POST', 45000);
          if (!mounted.current) return;
          if (typeof answer.operationId !== 'string') { setPollNotice('unknownOperation'); await load(); return; }
          if (isSelf(answer.operation)) {
            setSelfOperationId(answer.operationId); setSelfState({ id: answer.operationId, phase: 'waiting', result: null, attempt: { id: answer.operationId } }); setChecked(new Set()); return;
          }
          setOperationId(answer.operationId); setChecked(new Set()); setSnapshot(current => ({ ...(current ?? {}), busy: { id: answer.operationId, phase: 'waiting' } }));
        } catch (issue) { if (mounted.current) { setError(errorInfo(issue)); await load().catch(() => {}); } } finally { if (mounted.current) setPending(''); }
      };
      const cancelSelfWait = async () => {
        if (!selfState?.id || selfState.phase !== 'waiting' || pending) return;
        setPending('cancel-wait');
        try { await read('cancel-wait', { id: selfState.id }, 'POST', 45000); await load(); }
        catch (issue) { setError(errorInfo(issue)); } finally { if (mounted.current) setPending(''); }
      };
      const cancelWait = async () => {
        const id = operationId || operationIdOf(snapshot?.busy); if (!id || pending || currentPhase !== 'waiting') return;
        setPending('cancel-wait'); setError(null);
        try { await read('cancel-wait', { id }, 'POST', 45000); if (mounted.current) { setPollNotice('cancelledWait'); setPollEpoch(value => value + 1); await load(); } }
        catch (issue) { if (mounted.current) setError(errorInfo(issue)); } finally { if (mounted.current) setPending(''); }
      };
      const runLocks = async () => {
        if (!openName || pending || busy) return; const revision = generation.current; setPending('locks'); setError(null);
        try { const answer = await read('locks', { name: openName }, 'POST', 45000); if (mounted.current && revision === generation.current) setLocks(answer); }
        catch (issue) { if (mounted.current && revision === generation.current) setError(errorInfo(issue)); } finally { if (mounted.current && revision === generation.current) setPending(''); }
      };
      const toggle = (item, enabled) => {
        if (!eligible(item) || pending || busy) return;
        if (enabled && item.mode === 'host-self-update') { setChecked(new Set([item.name])); return; }
        if (enabled && baseItems.some(candidate => candidate.mode === 'host-self-update' && checked.has(candidate.name))) { setChecked(new Set([item.name])); return; }
        if (enabled && !checked.has(item.name) && checked.size >= 20) { setError({ code: 'batch-limit', diagnostic: '' }); return; }
        setChecked(current => { const next = new Set(current); if (enabled) next.add(item.name); else next.delete(item.name); return next; });
      };
      const reasonText = reason => localText(t, 'reason.' + string(reason), string(reason) || t('unknown'));
      const errorText = error?.code === 'timeout' ? t('timeout') : error?.code === 'batch-limit' ? t('batchLimit') : ['stale-confirmation', 'state-changed'].includes(error?.code) ? t('stale') : error?.code === 'busy' ? t('externalBusy') : localText(t, 'reason.' + string(error?.code), t('requestFailed'));
      const detailBundle = diagnosis?.bundle ?? byName.get(openName);
      const operationItems = array(operation?.record?.items);
      const staging = currentPhase === 'waiting' && operationItems.some(item => item.status === 'preparing');
      const activeGuide = pending !== 'scan' && !busy && manualGuide && baseItems.some(item => item.name === manualGuide.name
        && item.version === manualGuide.from && item.manualUpdate?.status === 'candidate' && item.manualUpdate.to === manualGuide.to) ? manualGuide : null;
      useEffect(() => { if (busy) setManualGuide(null); }, [busy]);
      const checkManualUpdate = async item => {
        if (busy || pending || item.manualUpdate?.status !== 'candidate') return;
        setPending('manual-guide'); setManualGuide(null); setError(null);
        try {
          const guide = await read('manual-update-guide', { name: item.name, version: item.latestVersion }, 'POST', 180000);
          if (!mounted.current) return;
          if (guide.status !== 'verified' || guide.name !== item.name || guide.from !== item.version || guide.to !== item.latestVersion
            || !['setup', 'install', 'rollback'].every(key => !!string(guide[key]))) throw Object.assign(new Error(), { code: 'manual-update-selection-changed' });
          setManualGuide(guide);
        } catch (issue) { if (mounted.current) setError(errorInfo(issue)); }
        finally { if (mounted.current) setPending(''); }
      };
      const pluginRows = baseItems.map(item => {
        const pendingRestartPhase = ['queued', 'running'].includes(restartStatus?.phase) && restartStatus.name === item.name ? restartStatus.phase : '';
        const shown = pendingRestartPhase ? { ...item, restartPhase: pendingRestartPhase } : activeGuide?.name === item.name ? { ...item, manualUpdate: activeGuide } : item;
        const offerRestart = restartUpdateCandidate(item) && !restartBusy;
        const reasons = array(item.reasons).length ? h('details', { className: 'pud-small', style: { marginTop: 5 } },
          h('summary', null, t('reasonTitle')),
          h('ul', { className: 'pud-list' }, ...item.reasons.map((reason, i) => h('li', { key: i }, reasonText(reason))))) : null;
        return h('tr', { key: item.name, role: 'row', 'data-open': item.name === openName, 'data-package': item.name },
          h('td', { role: 'cell' }, h('input', { type: 'checkbox', className: 'pud-check', checked: checked.has(item.name) && eligible(item), disabled: !eligible(item) || !!pending || busy,
            'aria-label': t('select') + ' ' + item.name, onChange: event => toggle(item, event.target.checked) })),
          h('td', { role: 'cell', className: 'pud-package-cell pud-break pud-full-cell' }, h('strong', null, item.name),
            item.runtimePackaging==='union-dependency-generation' ? h('p',{className:'pud-muted pud-small'},t('unionGenerationSource')) : item.doctorArchive === true ? h('p', { className: 'pud-muted pud-small' }, t('archiveSourceIdentity')) : null),
          h('td', { role: 'cell' }, cellLabel('currentVersion', t), valueOf(item.version, t('noValue'))),
           h('td', { role: 'cell' }, cellLabel('latestVersion', t), h(VersionValue, { item, t })),
          h('td', { role: 'cell', className: 'pud-full-cell' }, cellLabel('status', t), h('p', { className: 'pud-small', style: { margin: 0 }, 'data-quick-status': quickStatus(shown) }, quickStatusText(shown, t)),
            item.packagePreflight?.hostDependencies?.length ? h('span', { className: 'pud-impact pud-small', style: { marginInlineStart: 6 }, 'data-testid': 'pud-host-dependencies-badge' }, t('hostDependenciesBadge')) : null,
            h('details', { className: 'pud-small', style: { marginTop: 4 } }, h('summary', null, t('rowDetails')),
              h(VersionState, { item, t }),
              item.mode === 'host-self-update' ? h('p', { className: versionStates(item).version === 'not-checked' ? 'pud-muted pud-small' : 'pud-impact pud-small' },
                versionStates(item).version === 'not-checked' ? t('selfCheckHelp') : [t('selfMode'), ' · ', t('selfHelp')]) : null,
              item.mode === 'host-self-update' && item.sourceKind === 'git' ? h('details', { className: 'pud-small' }, h('summary', null, t('githubHead')), h(CommitDetails, { value: item, t })) : null,
              highImpactWarning(item) ? h('p', { className: 'pud-impact pud-small' }, t('highImpact')) : null,
              h(InformationWarnings, { item, t }),
              item.preflightError ? h('p', { className: 'pud-muted pud-small', 'data-testid': 'pud-preflight-error' }, t('preflightRetryHint')) : null,
              item.packagePreflight?.hostDependencies?.length ? h('p', { className: 'pud-impact pud-small', 'data-testid': 'pud-host-dependencies' }, t('hostDependenciesWarning').replace('{list}', item.packagePreflight.hostDependencies.join(', '))) : null,
              eligible(item) && item.generationPreflight?.compaction === 'fresh-desktop'
                 ? h('p', { className: 'pud-muted pud-small', 'data-testid': 'pud-online-compaction' }, t('oldGenerationsCompacted')) : null,
               item.generationPreflight?.status === 'download-required' ? h('p', { className: 'pud-muted pud-small', 'data-testid': 'pud-dependency-closure' },
                t('dependencyClosurePlanned').replace('{packages}', String(item.generationPreflight.closurePackages ?? '?'))) : null,
              reasons)),
          h('td', { role: 'cell', className: 'pud-full-cell' }, h('div', { className: 'pud-inline' }, h('button', { type: 'button', className: 'pud-btn pud-btn-compact', disabled: !!pending,
            onClick: () => setOpenName(current => current === item.name ? '' : item.name), 'aria-expanded': openName === item.name }, t('diagnosis')),
            offerRestart ? h('button', { type: 'button', className: 'pud-btn pud-btn-compact pud-btn-primary', disabled: !!pending || busy,
              'aria-label': t('restartUpdateAction') + ' · ' + item.name, 'data-testid': 'pud-restart-update-prepare',
              onClick: () => reviewRestartUpdate(item) }, t('restartUpdateAction')) : null,
            !offerRestart && !restartBusy && item.manualUpdate?.status === 'candidate' && shown.manualUpdate?.status !== 'verified' ? h('button', {
              type: 'button', className: 'pud-btn pud-btn-compact', disabled: !!pending || busy,
              'aria-label': t('manualCheck') + ' · ' + item.name, 'data-testid': 'pud-manual-update-check',
              onClick: () => checkManualUpdate(item),
            }, t('manualCheck')) : null,
             item.preflightError || item.packagePreflight?.status === 'failed' ? h(ReportButton, { name: item.name, onReport: copyReport, reportNotice, t }) : null,
            recoveryEligible(item) ? h('button', { type: 'button', className: 'pud-btn pud-btn-compact', disabled: !!pending || busy, onClick: () => { void prepareRestore(item.name); }, 'data-testid': 'pud-restore' }, t('restore')) : null,
            migrationEligible(item) ? h('button', { type: 'button', className: 'pud-btn pud-btn-compact', disabled: !!pending || busy || !!checked.size, onClick: () => { void prepareMigration(item.name); }, 'data-testid': 'pud-migrate' }, t('migrateSource')) : null)));
      });
      const pluginTable = !snapshot ? null : !baseItems.length ? h('p', { className: 'pud-muted' }, t('empty')) : h('div', { className: 'pud-table-region' },
        h('table', { role: 'table', className: 'pud-table pud-list-table', 'data-testid': 'pud-plugin-table' },
          h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, ...['select', 'package', 'currentVersion', 'latestVersion', 'status', 'actions'].map(key => h('th', { key, scope: 'col', role: 'columnheader' }, t(key))))),
          h('tbody', { role: 'rowgroup' }, ...pluginRows)));
      const footer = h('div', { className: 'pud-toolbar pud-footer' },
        h('div', { className: 'pud-inline' },
          h('button', { type: 'button', className: 'pud-btn', disabled: !!pending || busy || !normalAvailable.length,
            onClick: () => setChecked(new Set(normalAvailable.slice(0, 20).map(item => item.name))), 'data-testid': 'pud-select-all' }, t(normalAvailable.length > 20 ? 'selectFirstBatch' : 'selectAll')),
          h('button', { type: 'button', className: 'pud-btn', disabled: !!pending || busy || !checked.size,
            onClick: () => setChecked(new Set()), 'data-testid': 'pud-clear-selection' }, t('clearSelection')),
          h('span', { className: 'pud-muted pud-small', 'aria-live': 'polite' }, t('selectedCount') + ' ' + selected.length + ' · ' + t('availableCount') + ' ' + available.length)),
        h('button', { type: 'button', className: 'pud-btn pud-btn-primary', disabled: !!pending || busy || !selected.length || selected.length > 20,
          'aria-busy': pending === 'prepare' || pending === 'commit', onClick: () => { void prepare(); }, 'data-testid': 'pud-update-selected' },
          pending === 'prepare' || pending === 'commit' ? h('span', { className: 'pud-spinner', 'aria-hidden': true }) : null,
          t(pending === 'prepare' ? 'reviewing' : pending === 'commit' ? 'queuing' : 'updateSelected') + (selected.length ? ' (' + selected.length + ')' : '')));
      const mainList = h('section', { className: 'pud-card' }, h('h2', null, t('installed')),
        h('p', { className: 'pud-muted pud-small' }, t('scanHint')),
        scanResult?.checkedAt ? h('p', { className: 'pud-muted pud-small' }, t('lastChecked') + ': ', dateText(scanResult.checkedAt, locale, t)) : null,
        footer, pluginTable,
        pending === 'manual-guide' ? h('p', { role: 'status', className: 'pud-muted pud-small' }, t('manualChecking')) : null,
        activeGuide ? h('section', { ref: manualRegion, tabIndex: -1, className: 'pud-note pud-break', 'aria-label': t('manualSteps'), role: 'region' },
          h('p', { role: 'status' }, h('strong', null, t('quick.manual-update-verified'), ' · ', activeGuide.name, ' ', activeGuide.from, ' → ', activeGuide.to)),
          h(ManualUpdateSteps, { key: activeGuide.name + ':' + activeGuide.checkedAt, guide: activeGuide, t })) : null,
        available.length > 20 ? h('p', { className: 'pud-muted pud-small' }, t('batchLimit')) : null,
        scanResult && !available.length ? h('p', { className: 'pud-muted pud-small' }, t('noAvailable')) : !scanResult ? h('p', { className: 'pud-muted pud-small' }, t('uncheckedHint')) : null);
      const processRows = array(locks?.processes).map((item, i) => h('tr', { key: i },
        h('td', null, valueOf(item.pid, t('noValue'))),
        h('td', { className: 'pud-break' }, valueOf(item.applicationName ?? item.name, t('noValue'))),
        h('td', null, valueOf(item.startTime, t('noValue')))));
      const lockView = locks ? h('div', null,
        h('h3', null, t('locks')), h('p', { className: 'pud-muted pud-small' }, t('lockIntro')),
        h('div', { className: 'pud-note' + (locks.status === 'checked' && locks.evidence !== 'unknown' ? '' : ' pud-warning') }, t(locks.status === 'checked' && locks.evidence !== 'unknown' ? 'lockChecked' : 'lockUnknown')),
        h(Finding, { finding: locks.classification, t }), h('h3', null, t('processes')),
        processRows.length ? h('div', { className: 'pud-table-wrap' }, h('table', { className: 'pud-table' },
          h('thead', null, h('tr', null, ...['pid', 'application', 'startTime'].map(key => h('th', { key }, t(key))))), h('tbody', null, ...processRows))) : h('p', { className: 'pud-muted' }, t('noProcesses')),
        h('details', null, h('summary', null, t('files') + ' (' + array(locks.files).length + ')'), h(SourceDetails, { value: locks, t, label: null }))) : null;
      const detailView = openName ? h('section', { className: 'pud-card', 'data-testid': 'pud-diagnosis' },
        h('div', { className: 'pud-detail-head' }, h('h2', { className: 'pud-break' }, t('diagnosis') + ' · ' + openName),
          h('button', { type: 'button', className: 'pud-btn pud-btn-compact', disabled: !!pending, onClick: () => setOpenName('') }, t('closeDetails'))),
        detailBundle ? h('dl', { className: 'pud-definition pud-small', style: { marginTop: 14 } },
          h('dt', null, t('hostState')), h('dd', null, h(Badge, { value: string(detailBundle.state) || 'unknown', prefix: 'state', t })),
          h('dt', null, t('rows')), h('dd', null, valueOf(detailBundle.activeRows, 0) + ' / ' + valueOf(detailBundle.totalRows, 0)),
          h('dt', null, t('source')), h('dd', null, localText(t, installedSourceLabel(detailBundle), t('noValue')))) : null,
        h('div', { className: 'pud-toolbar', style: { marginTop: 14 } }, h('button', { type: 'button', className: 'pud-btn', disabled: !!pending || busy || !detailBundle?.installed,
          onClick: () => { void runLocks(); } }, t('locks')), recoveryEligible(detailBundle) ? h('button', { type: 'button', className: 'pud-btn', disabled: !!pending || busy, onClick: () => { void prepareRestore(openName); }, 'data-testid': 'pud-detail-restore' }, t('restore')) : null,
          migrationEligible(detailBundle) ? h('button', { type: 'button', className: 'pud-btn', disabled: !!pending || busy || !!checked.size, onClick: () => { void prepareMigration(openName); }, 'data-testid': 'pud-detail-migrate' }, t('migrateSource')) : null,
          h(ReportButton, { name: openName, onReport: copyReport, reportNotice, t, testId: 'pud-copy-report-detail' })),
        migrationEligible(detailBundle) ? h('p', { className: 'pud-note pud-warning' }, t('migrationHelp')) : null,
        recoveryEligible(detailBundle) ? h('div', { className: 'pud-note pud-warning' }, h('strong', null, t('recoveryTarget') + ': ', detailBundle.restoreVersion), h('p', { className: 'pud-muted pud-small' }, t('recoveryHelp'))) : null,
        h(Finding, { finding: diagnosis?.classification, t }), lockView,
        h('details', { className: 'pud-small', style: { marginTop: 14 } }, h('summary', null, t('detail')), h(SourceDetails, { value: diagnosis, t, label: null }))) : null;
      const observedSteps = array(operation?.steps).length ? h('details', null, h('summary', null, t('steps')),
        h('ol', { className: 'pud-list' }, ...operation.steps.map((step, i) => h('li', { key: i },
          stepText(step, t), step.name ? h('span', { className: 'pud-break' }, ' · ', step.name) : null)))) : null;
      const recovering = isRestore(operation?.record?.operation), migrating = isMigration(operation?.record?.operation);
      const installProgress = operation?.installProgress;
      const logChunks = boundedLogs(operation?.boundedlogs ?? operation?.boundedLogs ?? operation?.logs);
      const installView = installProgress ? h('p', { className: 'pud-inline' }, t('installProgress') + ': ',
        h(Badge, { value: string(installProgress.phase) || 'unknown', prefix: 'install', t }), string(installProgress.name)) : null;
      const logView = logChunks.length ? h('details', null, h('summary', null, t('logDetails')),
        h('p', { className: 'pud-muted pud-small' }, t('logBound')), h('pre', { className: 'pud-json', tabIndex: 0 },
          logChunks.map(chunk => [chunk.name, chunk.stream, chunk.text].filter(Boolean).join(' · ')).join('\n'))) : null;
      const progress = !selfPending && normalBusy || pollNotice ? h('section', { className: 'pud-card', 'aria-live': 'polite' },
        h('h2', null, t(pollNotice || ['unknown','interrupted'].includes(currentPhase) ? 'progressUnknown' : snapshot?.externalBusy && !operationId ? 'externalBusy' : staging ? 'staging' : currentPhase === 'waiting' ? 'waiting' : migrating ? 'migratingSource' : recovering ? 'restoring' : 'running')),
        h('p', { className: 'pud-muted' }, t(pollNotice || ['unknown','interrupted'].includes(currentPhase) ? 'progressUnknownDetail' : staging ? 'stagingDetail' : currentPhase === 'waiting' ? 'waitingDetail' : 'runningDetail')),
        h('p', { className: 'pud-muted pud-small' }, t('continuing')),
        operation?.waiting ? h('p', { className: 'pud-muted pud-small' }, t('activeTasks') + ': ' + valueOf(operation.waiting.runningAgents, t('unknown'))) : null,
        currentPhase === 'waiting' ? h('div', { className: 'pud-note' },
          h('p', { className: 'pud-muted pud-small', style: { margin: '0 0 8px' } }, t('cancelWaitHelp')),
          h('button', { type: 'button', className: 'pud-btn', disabled: !!pending, onClick: () => { void cancelWait(); }, 'data-testid': 'pud-cancel-wait' }, t('cancelWait'))) : null,
        installView, logView, observedSteps,
        pollNotice ? h('div', { className: 'pud-note pud-warning', role: 'status' }, t(pollNotice),
          h('div', { style: { marginTop: 8 } }, h('button', { type: 'button', className: 'pud-btn', disabled: !!pending,
            onClick: () => { setPollNotice(''); setPollEpoch(value => value + 1); void refresh(); } }, t('checkProgress')))) : null) : null;
      const results = operation?.record ? h('section', { className: 'pud-card' },
        h('h2', null, t(operationResultTitle(operation.record.operation))),
        terminalPhase(operation.phase) ? h(BatchSummary, { record: operation.record, t }) : null,
        terminalPhase(operation.phase) && ['failed', 'unknown'].includes(operation.record.outcome) && operationItems.every(item => item.status === 'skipped')
          ? h(ReportButton, { id: operation.record.id, onReport: copyReport, reportNotice, t, all: true, testId: 'pud-copy-report-batch' }) : null,
        operationItems.length ? h(BatchTable, { key: operation.record.id, items: operationItems, t, onRestore: prepareRestore, busy: busy || !!pending, recoveries: currentItems, onReport: copyReport, reportNotice, operationId: operation.record.id }) : h('p', { className: 'pud-muted' }, t('noResults')),
        h('details', { className: 'pud-small', style: { marginTop: 12 } }, h('summary', null, t('operationRawDetail')), h(SourceDetails, { value: operation, t, label: null }))) : null;
      const selfOutcome = selfState?.result?.result?.application === 'applied' && !selfState.verifiedApplied ? 'unknown' : string(selfState?.result?.result?.application) || string(selfState?.result?.outcome) || 'unknown';
      const selfView = selfState ? h('section', { className: 'pud-card', 'data-testid': 'pud-self-update', 'aria-live': 'polite' },
        h('h2', null, t('selfResult')),
        h('p', null, t(selfState.phase === 'handed-off' ? 'selfHandedOff' : selfState.phase === 'waiting' ? 'waiting' : selfState.phase === 'unknown' ? 'selfUnknown' : 'finished'), ' · ', h(Badge, { value: selfOutcome, prefix: 'outcome', t })),
        h('p', { className: 'pud-muted pud-small' }, t('selfContinuing')),
        h('p', { className: 'pud-note pud-warning' }, t('selfGateHelp')),
        selfState.attempt ? h('p', null, valueOf(selfState.attempt.from, t('noValue')), ' → ', valueOf(selfState.attempt.to, t('noValue'))) : null,
        h(CommitDetails, { value: selfState.attempt, t }),
        h(Verification, { verification: selfState.verification, t }),
        selfState.result?.restore ? h('div', { className: 'pud-note' }, t('recoveryOutcome'), ' · ', h(Badge, { value: string(selfState.result.restore.application) || 'unknown', prefix: 'outcome', t }), h(Verification, { verification: selfState.restoreVerification, t })) : null,
        selfState.warning ? h('p', { className: 'pud-warning' }, t('selfUnknown')) : null,
        selfState.phase === 'waiting' ? h('button', { type: 'button', className: 'pud-btn', disabled: !!pending, onClick: () => { void cancelSelfWait(); } }, t('cancelWait')) : null,
        h('details', null, h('summary', null, t('detail')), h(SourceDetails, { value: selfState, t, label: null }))) : null;
      const restart = snapshot?.restart;
      const ownHandoff = value => value && (restartStatus?.id && value.queueId === restartStatus.id
        || waitingRestartUpdate(restartStatus) && value.name === restartStatus?.name && value.from === restartStatus?.from && value.to === restartStatus?.to);
      const restartPending = ownHandoff(restart?.pending) ? null : restart?.pending;
      const restartLast = ownHandoff(restart?.last) ? null : restart?.last;
      const restartNotice = !restartPending && !restartLast ? null : h('div', { className: 'pud-note' + (restartLast && restartLast.outcome !== 'applied' ? ' pud-warning' : ''), role: 'status', 'data-testid': 'pud-restart' },
        h('strong', null, restartPending ? t('restartPending') : t(restartLast.outcome === 'applied' ? 'restartApplied' : restartLast.outcome === 'rolled-back' ? 'restartRolledBack' : 'restartUnknown')),
        h('span', { className: 'pud-muted pud-small' }, ' · ', (restartPending ?? restartLast).name, ' ', restartPending ? restartPending.from + ' → ' + restartPending.to : restartLast.outcome === 'rolled-back' ? restartLast.from : restartLast.to));
      const header = h('header', { className: 'pud-header' },
        h('div', null, h('h1', null, t('title'), snapshot?.doctorVersion ? h('span', { className: 'pud-muted', style: { fontSize: 12, marginInlineStart: 10, fontWeight: 400 } }, 'v' + snapshot.doctorVersion) : null), h('p', { className: 'pud-subtitle pud-muted' }, t('intro')),
          h('div', { className: 'pud-meta pud-muted' }, h('span', null, t('profile') + ': ', valueOf(snapshot?.profile, t('noValue'))), h('span', null, t('runtime') + ': ', valueOf(snapshot?.runtimeVersion, t('noValue'))))),
        h('div', { className: 'pud-toolbar' },
          h('button', { type: 'button', className: 'pud-btn', disabled: !!pending, onClick: () => { void refresh(); }, 'data-testid': 'pud-refresh' }, t('refresh')),
          h(ReportButton, { onReport: copyReport, reportNotice, t, all: true }),
          h('button', { type: 'button', className: 'pud-btn pud-btn-primary', disabled: !!pending || busy, 'aria-busy': pending === 'scan', onClick: () => { void scan(); }, 'data-testid': 'pud-scan' },
            pending === 'scan' ? h('span', { className: 'pud-spinner', 'aria-hidden': true }) : null, t(pending === 'scan' ? 'scanning' : 'scan'))));
      const failure = error ? h('div', { className: 'pud-note pud-error', role: 'alert' },
        h('strong', null, errorText),
        error.diagnostic || error.code ? h('details', null, h('summary', null, t('detail')),
          error.code ? h('p', { className: 'pud-break' }, error.code) : null,
          error.diagnostic ? h('p', { className: 'pud-break' }, error.diagnostic) : null) : null,
        !error.diagnostic && !['batch-limit', 'union-compaction-evidence-changed', 'union-preflight-changed'].includes(error.code) ? h('p', null, t('transportFailed')) : null) : null;
      const history = h('section', { className: 'pud-card' }, h('h2', null, t('history')),
        array(snapshot?.history).length ? snapshot.history.slice(0, 12).map(record => h(Record, { key: record.id, record, t, locale, onRestore: prepareRestore, busy: busy || !!pending, recoveries: currentItems, onReport: copyReport, reportNotice })) : h('p', { className: 'pud-muted' }, t('noHistory')));
      const limits = array(snapshot?.limitations).length ? h('details', { className: 'pud-muted pud-small' }, h('summary', null, t('limitations')),
        h('ul', { className: 'pud-list' }, ...snapshot.limitations.map((item, i) => h('li', { key: i }, string(item))))) : null;
      // Everything below answers "what next?" — technical evidence lives in one
      // collapsed diagnostics section instead of the normal reading path.
      const syncProblem = syncFailure || hasSeenSyncFailure;
      const selfActive = !!selfState && (!!selfState.attempt && !selfState.result || ['waiting', 'handed-off'].includes(string(selfState.phase)));
      const diagnostics = h('details', { className: 'pud-card', 'data-testid': 'pud-diagnostics' },
        h('summary', null, t('diagnostics')),
        h('p', { className: 'pud-muted pud-small' }, t('diagnosticNote')),
        h('p', { className: 'pud-muted pud-small' }, t('safety')),
        h('p', { className: 'pud-muted pud-small' }, t('sourcePublicOnly')),
        h('p', { className: 'pud-muted pud-small pud-feedback', 'data-testid': 'pud-feedback' },
          t('feedbackNote') + ' ', h('a', { href: 'https://github.com/elaina-agi/dsh-plugin-update-doctor/issues', target: '_blank', rel: 'noreferrer noopener' }, t('feedbackLink'))),
        syncProblem ? null : h(ClientSync, { state: clientSync, retryClient, t }),
        selfActive ? null : selfView,
        h(ProxyPanel, { t, read, busy: busy || !!pending }),
        history, limits);
      const scanBar = pending === 'scan' && scanProgress ? (() => {
        const total = Math.max(0, Number(scanProgress.total) || 0), done = Math.min(total || Number.MAX_SAFE_INTEGER, Math.max(0, Number(scanProgress.done) || 0));
        const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
        const label = scanProgress.phase === 'complete' ? t('scan.phase.complete')
          : scanProgress.current ? t('scanProgressLabel').replace('{name}', string(scanProgress.current)).replace('{done}', String(Math.min(done + 1, total || done + 1))).replace('{total}', String(total || '?'))
            : t('scan.phase.' + (string(scanProgress.phase) || 'versions'));
        return h('div', { className: 'pud-progress', role: 'status', 'aria-live': 'polite', 'data-testid': 'pud-scan-progress' },
          h('div', { className: 'pud-progress-head' }, h('span', { className: 'pud-break' }, label), total > 0 ? h('span', { className: 'pud-muted pud-small' }, pct + '%') : null),
          h('div', { className: 'pud-progress-track', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct },
            h('div', { className: 'pud-progress-bar', style: { width: pct + '%' } })));
      })() : null;
      const pendingLabel = {
        scan: 'scanning', 'prepare-migration': 'reviewingMigration', 'prepare-restore': 'reviewingRestore',
        'prepare-union-restart': 'restartUpdateReviewing', 'confirm-union-restart': 'restartUpdateScheduling',
        'cancel-union-restart': 'restartUpdateCancelling',
      }[pending] ?? 'loading';
      return h('div', { className: 'pud-page' }, h('style', null, CSS),
        h('div', { className: 'pud-wrap' }, header, scanBar,
          reportNotice ? h('p', { className: 'pud-note pud-muted pud-small', role: 'status', 'data-testid': 'pud-report-notice' },
            reportNotice.state === 'loading' ? t('reportLoading') : reportNotice.state === 'unavailable' ? t('reportUnavailable') : reportNotice.state === 'failed' ? t('reportFailed') : t('reportCopied') + ' · ' + t('reportHint')) : null,
          reportText ? h('details', { className: 'pud-card pud-small pud-report-view', 'data-testid': 'pud-report-view', ...(reportNotice?.state === 'failed' ? { open: true } : {}) },
            h('summary', null, t('showReport')),
            h('pre', { className: 'pud-json', ref: reportPreview, tabIndex: 0, 'data-testid': 'pud-report-json' }, reportText)) : null,
          restartStatus ? h(RestartUpdateNotice, { status: restartStatus, t, locale, disabled: !!pending, pollLost: restartPollLost,
            onCancel: () => cancelRestartUpdate() }) : null,
          restartNotice, failure,
          snapshot?.persistenceWarning ? h('div', { className: 'pud-note pud-warning', role: 'status' }, t('persistence') + ': ', string(snapshot.persistenceWarning)) : null,
           snapshot?.truncationWarning ? h('div', { className: 'pud-note pud-muted', role: 'status' }, t('historyTruncated')) : null,
          pending && !(pending === 'scan' && scanProgress) ? h('div', { className: 'pud-inline pud-muted', role: 'status', 'aria-live': 'polite' }, h('span', { className: 'pud-spinner', 'aria-hidden': true }), t(pendingLabel)) : null,
          syncProblem ? h(ClientSync, { state: clientSync, retryClient, t }) : null, selfActive ? selfView : null,
          progress, results, mainList, detailView, diagnostics),
        plan ? h(ConfirmDialog, { plan, t, locale, onCancel: () => setPlan(null), onConfirm: policy => { void commit(policy); } }) : null,
        !plan && restartPlan ? h(RestartUpdateDialog, { plan: restartPlan, t, locale, onCancel: () => setRestartPlan(null),
          onConfirm: confirmRestartUpdate }) : null);
    }
    return {
      inject: ['slots', 'modules'],
      apply(ctx) {
        ctx.inject(['locale'], scope => {
          scope.effect(() => scope.locale.register(NS, { en: EN, zh: ZH }), 'plugin-update-doctor: locale');
          const t = scope.locale.bind(NS);
          scope.slots.inject('sidebar.panellist', function* () {
            yield scope.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 35, label: () => t('panel'), locale: NS }, ({ size }) => h(DoctorIcon, { size }));
          });
          scope.slots.inject('plugins.detail.section', function* () {
            yield scope.slots.register({ name: 'plugins.detail.section', id: 'plugin-update-doctor-archive-versions', order: 35, locale: NS,
              inject: () => {
                const layout = scope.get('layout');
                return { openPanel: typeof layout?.selectPanel === 'function' ? () => layout.selectPanel(PANEL_ID) : undefined };
              } }, props => detailSubjectCandidate(props.subject) ? h(DetailArchiveCheck, { subject: props.subject, t: props.t, openPanel: props.openPanel }) : null);
          });
          scope.slots.inject('main', function* () {
            yield scope.slots.register({ name: 'main', key: PANEL_ID, locale: NS, inject: () => ({
              hooks: { locale: scope.locale, clientSync: scope.modules.entries.state },
              retryClient: () => scope.modules.entries.retry(),
            }) }, props => h(PanelBoundary, { message: props.t('renderFailed') }, h(DoctorPanel, props)));
          });
        });
      },
    };
  },
});
