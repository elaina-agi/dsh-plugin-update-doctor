# 插件在线更新 · 使用与边界

> **v0.7.0 · Windows x64 · 独立第三方插件。** 三条车道：普通 npm 更新、结构型插件覆盖安装、更新器自身升级。安装前只核对来源、包身份与字节完整性、归档卫生和“不碰恢复控制面”四条不变量，不再审查某个上游版本的形态。可在诊断区为本更新器自己的下载设置本机代理，并对比直连／经代理的连通性。真实验证范围见[验证记录](<VERIFICATION.md>)。

## 使用流程

**检查全部更新 → 勾选符合条件的兼容正式版 → 一键更新所选 → 核对并确认 → 查看逐项结果。**

- 初次打开只读取安装状态，不自动查版本、不自动勾选。每批最多20项。
- “版本检查”和“在线更新条件”分别显示；普通 npm 候选先通过只读的新旧原包及当前依赖预检才可勾选。下载／校验失败仍保留发现新版，给出具体原因；扫描不生成 stage 或确认票据，准备和执行前仍重验。检查结果只针对显示的查询源。
- 确认默认取消；更新前默认**等待当前任务自然结束**。
- 若选择停止当前智能体活动，必须额外明确同意，并知晓排队输入会清除、已完成工具副作用不能撤销。之后仍等待已经开始的工作结束；外部终端／独立 Worker 不会被杀掉。
- DSH 不自动退出或重启。普通批次替换期间暂缓新步骤；更新器自身升级不与普通批次混合，其旧门禁在卸载时释放。
- 逐项执行，失败或需重启时停止／跳过后续项。目标失败与旧版恢复分别记录；恢复成功不等于升级成功。
- 开始替换前可取消等待。离开面板不取消已确认的宿主管理操作；未知结果不自动重发。

## 当前限定支持

- **普通 npm 插件**：兼容正式版、来源与归档预检通过后，使用官方精确版本更新，保留npm来源和官方后续版本资格；核验实际文件及Host激活。若宿主自己的回滚也失败（通常是网络或镜像问题），用已暂存的**上一版原包**本地装回，来源变成临时本地归档，可在面板重新迁移回 npm。
- **旧普通 Doctor 归档**：只对匹配记录、身份和字节核验通过的安装，经独立确认从npm重装同版本；不是升级或任意本地来源迁移。自身与Git／链接来源不适用。
- **带依赖的插件**：0.7.0 起不再把依赖重排进本地代际归档，和普通 npm 插件走同一条官方安装路径；`!!js` 声明只作为惰性 YAML 数据解析，不执行。
- **公共镜像**：限固定 `registry.npmmirror.com` 的已审查路径，与官方同版本归档比对，额外确认来源风险，不偷偷修改Host配置。普通更新和自身升级的来源规则分别核验。
- **本地 HTTP 代理（0.6.16）**：可在诊断区为**本更新器自己的下载**设置一个本机 http 代理（仅 `127.0.0.1`／`::1`／`localhost`，不支持 SOCKS、https 代理或凭据），并提供直连/经代理两段连通性测试。它不改变宿主插件管理器与 pnpm 的网络设置，因此不加速安装与重载；设置存于本插件缓存，不上传。
- **结构型插件（WSL 等）**：0.7.0 起用**未修改的公开原包**直接覆盖安装，不再生成 `g/<hash>` 派生目录，也不再维护“已审查行集合”。覆盖安装避免了先卸载导致的重复服务注册竞态。装后核对版本、字节、预期宿主行是否 active，不符则用上一版原包覆盖回去。来源仍是本地归档，不伪装 npm，也不恢复内置 Versions 资格；宿主加载成功不代表已有 WSL 会话已换代。
- **更新器自身**：单独核对并确认官方Host交接。npm官方、固定公共镜像、固定公开GitHub完整提交各有独立限制；GitHub主分支HEAD不是签名Release。安装和恢复均可能失败。
- **官方详情扩展**：由本更新器提供独立归档检查和打开面板入口，仅只读检查／导航，不替代内置Versions，不直接安装。

0.7.0 起不再有 WSL 专属的“已审查行集合”和派生代际：结构型插件的准入只看四条通用不变量（来源、身份与字节、归档卫生、恢复控制面不可触碰），行为差异由装后核验与回滚兜底。未来版本未实测不等于已证实不能更新，也不等于无条件放行。

## 带依赖的插件：已并入普通 npm 车道

0.7.0 删除了“把插件和依赖重排进本地代际归档”的整条路线：DSH 0.3.0-rc.1 会就地替换模块并驱逐旧图，重排已经换不来收益，反而多出一整套必须逐字节证明的派生归档。带依赖的插件现在与普通 npm 插件走同一条官方安装路径，依赖由包管理器解析，装后按实际解析树核验，不通过就回滚。

历史遗留的本地代际安装（旧版 Union 隔离归档、旧 WSL 派生目录）不再由本插件校验或重建：它们的字节已经不存在。面板会把它们显示为本地归档安装，恢复入口改为“装回上一版的公开原包”，需要时请通过官方管理器迁移回 npm 来源。

## 安全与验证边界

- 本插件仅Windows x64；不承诺所有Windows插件或所有DSH版本均可无重启更新。
- Host会按安装源及现有fallback重新下载目标／依赖。准备归档是核验证据，**不是原子替换或安装同一份字节的保证**。
- 记录未知、读取失败或实际状态变化时拒绝同包重发／恢复，不覆盖外部安装。
- 文件使用检查只提供辅助证据，不杀进程、不强制释放句柄、不提权、不改ACL，不批准脚本或版本豁免。
- 本机诊断不上传，分享前仍须人工检查脱敏内容。
- 真实镜像原包只读比对、Better Sidebar 隔离 Host 正常升级及目标安装被拒后恢复通过；本机真实 npm 0.5.0→0.5.3 自身升级和 WSL 升级已核验。**第二台设备、实际发行版任务连续性、真实镜像升级全过程、全部主题／英文／键盘／窄屏交互尚未全面验收**。源码检查与 Client 资源供给不是完整视觉验收。
- 运行要求为Windows x64、DSH插件运行Node≥24及受支持Host服务；只读文件使用助手需要.NET Framework4.x和执行许可。详情见[Windows运行要求](<WINDOWS_REQUIREMENTS.md>)。诊断不可用／未知不代表没有文件占用。

本文件作为使用说明，不声明图像型 `meta.detail`；插件详情使用README回退。详见[历史更新说明](<RELEASE_NOTES_0_5_1.md>)和[验证记录](<VERIFICATION.md>)。

---

# Plugin online updates · Usage and boundaries

> **v0.6.19 · Windows x64 · Independent third-party plugin.** Supports eligible online updates and separate self-update. The standard channel requires only a public source, verified target bytes and a verified rollback archive; declaration, peer and preset differences are verified after installation. Official npm, the fixed public mirror and public fallback plans require archive comparison, plan binding and additional consent without changing global registry settings. npmmirror permits one exact package/version redirect to its fixed CDN. Isolated pure-JS dependency generations are admitted by structure, not by a stored version pair, and ranges the verified installed closure cannot satisfy are downloaded from public npm and embedded. The diagnostics section offers an optional loopback-only proxy for this updater's own downloads with direct/proxied connectivity checks. User results, isolated tests and verification limits are recorded separately in [Verification](<VERIFICATION.md>).

**Check all updates → select eligible compatible stable releases → Update selected → review and confirm → inspect per-plugin results.**

The initial page reads installed state without querying versions or selecting targets. Each batch has at most20 targets. Version discovery and update eligibility are separate and scoped to the displayed source. Normal npm candidates can only be selected after read-only checks of the original and target archives; installed dependency evidence is recorded but does not block. Download or verification failures keep the newer version visible and explain why it cannot be selected. Confirmation defaults to Cancel and waiting for current tasks to finish naturally. Stopping current Agent activities requires additional consent; queued input is cleared and completed side effects cannot be undone. External terminals and independent Workers are never killed.

DSH is not automatically closed or restarted. New steps are deferred during ordinary replacement. Self-update is separate; its old gate ends on unload. Updates are sequential, and a failure or restart requirement stops/skips later targets. Target failure and restoration are separate outcomes. Leaving the panel does not cancel the Host operation; unknown outcomes are not resent.

## Narrow supported paths

- Normal npm updates use the public exact-version Host updater and verify saved source, installed bytes and activation. They preserve npm identity and future built-in version eligibility.
- Only identified, byte-verified older Doctor archives may migrate back to npm at the **same version**, after independent confirmation. Arbitrary local, Git, linked, self and WSL installations are not migrated.
- JS dependency, peer and preset changes are no longer refused up front by the standard channel: the public target archive is byte-verified, the previous archive is kept as a verified rollback, and the installed tree is inspected against the new manifest afterwards. Native bytes, Host runtime takeover and install scripts remain refused. Declarative `!!js` values are parsed as inert data, never executed.
- Fixed public-mirror paths require canonical archive comparison and additional source-risk consent. Host registry configuration is not silently changed; normal and self-update policies differ.
- The diagnostics section can point this updater's own downloads at a loopback `http://` proxy, with direct and proxied connectivity checks. The Host manager and pnpm keep their own networking, so installation and reload are not accelerated; the setting stays in this plugin's cache and is never uploaded.
- WSL candidates use public archive and generation packaging inspection instead of a fixed version allowlist or a pinned declaration contract. Production `0.26.2 → 0.29.0` generation update and preprepared old-package restoration passed in an owned isolated Host. The subsequent user-confirmed local upgrade also passed, with applied logs, resource/generation checks and 16/16 active Host rows. Old resources remain, source remains a local archive, and built-in Versions identity is not falsified. Existing sessions may retain old presets; real distro task continuity is not fully verified.
- Self-update is confirmed separately under its npm, fixed public-mirror or fixed full-commit GitHub policy. GitHub main HEAD is not a signed Release; installation and restoration may fail.
- The detail-page extension is a separate Doctor-owned archive check/navigation entry, not built-in Versions or an installer.

## Plugins with dependencies: one public-archive lane

v0.7.0 deletes the derived-generation route that re-packed a plugin and its dependency closure into a local archive. DSH 0.3.0-rc.1 replaces modules in place and evicts the old graph, so the rewrite bought nothing and cost a whole class of byte-proof inspection. Plugins with dependencies now update through the same official path as any npm plugin; the installed tree is verified afterwards and rolled back when it does not match.

Older local generation installs are no longer verified or rebuilt by this plugin — those bytes do not exist any more. The panel shows them as local-archive installs and offers a rollback to the exact published predecessor; migrating the source back to npm stays an explicit official-manager action.

## Limits

Windows x64 only. Host refetch/fallback and dependency transport mean prepared archives are evidence, not an atomic exact-byte installation. File-use checks never authorize process termination, forced unlocking, elevation, script approval or version exemptions. Local diagnostics are not uploaded; the panel can copy a bounded sanitized JSON report (versions, error codes, steps, recovery and installer-log excerpts) for user feedback; the ten most recent terminal failures are retained separately so a restart does not reduce a report to error codes alone. Source regressions, candidate archive resource checks and owned isolated stock Host installation/limited flows have passed. The user-confirmed local WSL upgrade passed and supplied screenshots confirm the Chinese dark panel/list; a second physical device, distro task continuity, other themes, English, keyboard and narrow-screen interactions remain unverified. The x64 file-use helper requires .NET Framework 4.x and execution permission; unavailable diagnostics do not establish absence of locks. See [Windows requirements](<WINDOWS_REQUIREMENTS.md>). README remains the plugin detail fallback; no image-only `meta.detail` is declared.
