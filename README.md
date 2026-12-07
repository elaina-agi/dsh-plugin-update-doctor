<div align="center">

<img src="./icon.svg" width="108" height="108" alt="插件在线更新的盾牌与扳手标志">

# DSH 插件在线更新

**简体中文** · [English](<docs/README.en.md>)

**官方插件市场更新不了的插件，也能在 DSH 内更新。**

WSL 环境类、依赖隔离类插件在官方面板里没有更新入口：它们的来源是本地归档，而官方只接受 registry 同名规格或固定提交的 Git。这个面板按依赖结构把这些插件更新完，安装仍由 **DSH 官方插件管理器**执行，装后再逐个核验。普通 npm 插件照旧走官方通道，另外支持集中检查、勾选批量更新和逐段耗时。

[![npm 发布版本](https://img.shields.io/npm/v/dsh-plugin-update-doctor?label=npm&color=276A73&logo=npm)](https://www.npmjs.com/package/dsh-plugin-update-doctor)
[![支持 Windows x64](https://img.shields.io/badge/Windows-x64-345784)](<docs/WINDOWS_REQUIREMENTS.md>)
[![MIT 许可证](https://img.shields.io/badge/License-MIT-5B6474)](<LICENSE>)

[安装](#安装) · [使用](#使用) · [支持范围](#支持范围) · [常见问题](#常见问题)

<!-- The diagram stays in the GitHub repository, outside the npm bundle. -->
<img src="https://raw.githubusercontent.com/elaina-agi/dsh-plugin-update-doctor/main/.github/readme-flow.svg" width="720" alt="更新流程：检查可用版本、确认更新、核验结果">

</div>

这是一个独立的第三方 DSH 插件。它通过 **DSH 官方插件管理器**执行安装。点击检查不会更新任何插件，实际更新需要你确认。

## 安装

在 DSH 的 **插件 → 添加插件** 中输入包名：

```text
dsh-plugin-update-doctor
```

安装完成后，从左侧打开 **插件在线更新**。面板跟随 DSH 的语言设置，可在 **设置 → 常规 → 语言** 切换简体中文或英文。

可用版本以管理器的实际查询为准；也可以用 `包名@版本` 指定某个已提供的版本。不要在 DSH 用户配置目录里手动运行 `npm install`。

**运行环境：**Windows x64；DSH `>=0.2.2-rc.3 <0.3.0`；DSH 实际使用的 Node.js `>=24`。只有 Windows 文件占用检测助手需要 .NET Framework 4.x 和执行许可；检测不可用不等于没有文件占用。[查看运行要求](<docs/WINDOWS_REQUIREMENTS.md>)

## 使用

1. **查新版。** 点击 **检查全部更新**。是否发现新版和是否满足在线更新条件分别显示，检查不会自动勾选。
2. **选目标并确认。** 勾选后点击 **一键更新所选**。每批最多 20 项；更新器自身要单独选。默认等当前智能体任务自然结束。若选择停止任务，排队输入可能被清除，已完成的操作不会撤销。
3. **看逐项结果。** 安装版本、宿主加载和当前网页组件同步分开看。某项失败或需要重启时，后续项目会跳过；DSH 不会自动退出或重启。恢复旧版不等于升级成功；结果未知时先核对安装状态，不要连续重试。
4. **嫌慢就展开一行。** 展开后能看到「安装前校验 / 宿主卸载安装重载 / 装后核验」各占多少毫秒，以及这一批的扫描与准备用时。真正的瓶颈通常在宿主与 pnpm，更新器不会为了快而跳过核验。[查看说明](<docs/VERIFICATION.md>)

## 支持范围

| 类型 | 怎么处理 |
| --- | --- |
| **普通 npm 插件** | 检查公开源的兼容正式版，核验新旧归档后交给官方管理器更新，保留 npm 来源。管理器会重新下载；预检不是原子替换，也不保证回滚一定成功。 |
| **在线替换受限的插件** | 只有出现「核验手动更新」时才需要按提示操作。若出现「退出后更新」，可在面板确认安排，从托盘退出并在 24 小时内重新打开 DSH；无需命令。 |
| **隔离依赖插件（如 Union Search）** | 符合条件时仍在同一个面板确认更新。按依赖结构选择隔离路径，不按插件名或版本白名单；新版可改变包内 JS 命令、导出、文件布局和纯 JS 依赖。来源会变成已核验的本地归档；只有宿主要求重启时才提示，由新进程核验并在确认失败时尝试回退。 |
| **WSL** | 符合条件时走独立的更新路径，来源可能变成本地归档；宿主加载成功不代表已有 WSL 会话已切换到新版。 |
| **更新器自身** | 符合条件的 npm 来源，或本仓库固定完整提交的 GitHub 安装，可单独确认更新；本地文件或链接安装不支持自更新。[查看自身更新规则](<docs/SELF_UPDATE.md>) |
| **私有源、本地配置包（如 MCP）、受保护插件** | 不按普通公开 npm 插件批量更新；出现在已安装列表中，不代表存在可查询的在线版本。 |

在受支持的 Windows Desktop 上，如果能核验上一次运行的 DSH 已退出，下一次在线更新会自动精简更早的运行文件，不用专门再退出。无法核验且达到旧代上限时，才提示「退出后更新」。验证通过后，隔离更新会保留一份核验过的回退归档，并自动清理能够确认已不再使用的旧归档，不需要手动删除。隔离路径不修复宿主热加载，也不保证所有插件都能无重启更新。只有结果已知、当前安装身份匹配且旧版归档可核验时，才可能提供旧版恢复入口。更新器不会自动批准安装脚本或兼容豁免，也不会强制解锁文件或关闭外部进程。

## 常见问题

- **有新版，为什么不能勾选？** 展开该行的「详情」。安装来源、DSH 兼容性或归档预检不符合条件时，不能勾选。普通 npm 插件的归档预检需要访问官方 npm，即使版本查询来自公共镜像。
- **检查或更新很慢，是不是没配代理？** 「诊断与历史记录」里有「本地代理」：只能填本机 `http://` 代理（如 `http://127.0.0.1:7890`），并可用「测试连通性」分别看直连与经代理的结果。它只影响本更新器自己的下载，不改变宿主管理器与 pnpm 的网络，所以不会加速安装与重载。
- **显示已更新，但网页组件同步失败？** 先刷新当前网页，再看组件是否恢复。刷新不等于重装；如果还失败，请附上具体插件名和错误提示。
- **同一个插件在两台电脑上结果不同？** 对比两台的更新器版本、目标插件版本和来源，再复制失败行的诊断报告。报告包含脱敏信息，分享前仍请人工检查路径和凭据。[提交问题](<https://github.com/elaina-agi/dsh-plugin-update-doctor/issues>)

## 更多文档

[Windows 支持](<docs/WINDOWS_SUPPORT.md>) · [依赖隔离](<docs/ISOLATED_DEPENDENCIES_0_5_6.md>) · [验证与版本记录](<docs/VERIFICATION.md>) · [发行与隐私规范](<docs/PUBLICATION.md>)

<details>
<summary>从源码开发与测试</summary>

使用 Node.js 24+ 和 pnpm 11，在仓库目录运行：

```powershell
pnpm install --frozen-lockfile --config.auto-install-peers=false --ignore-scripts
pnpm test
pnpm run check
```

**测试必须用 Node.js 24 及以上。** 用更低的 Node 跑 `pnpm test` 或 `npm test`，自身升级相关的用例会整体报 `self-node-runtime-unsupported`——那是版本检查生效，不是代码坏了。先确认 `node -v`；PowerShell 里可能是 nvm 切到了别的版本，而 DSH 自己运行在 Node 24 上。

离线回归和真实 DSH 更新验证不是一回事；覆盖范围见[验证记录](<docs/VERIFICATION.md>)。

</details>

[MIT 许可证](<LICENSE>)
