# v0.6.17：先把「25 秒」拆开

上一版加的阶段耗时有个问题：`executionMs` 25 秒被我一律说成「宿主卸载→装回→重载」。查了官方 `updateBundle` 的实现后发现不准确。

## 官方到底做了什么

`packages/boot/plugin-manager/src/index.ts:763`：

1. `pnpm view` 查版本；
2. `removeBundle`：`selectBundle(false)` + `reload()` 卸载 → **`pnpm remove`** → 再 reload；
3. `installBundle`：**`pnpm add --save-exact`** → 读 manifest、兼容性检查 → `selectBundle(true)` + reload 加载新模块；
4. 失败则再 remove + 装回旧版（又是两次 pnpm）。

一次更新固定两次 pnpm + 两到三次重载，且 `installBundle` 里有一条守卫（`index.ts:1029`）：HMR 存在且目标已安装时直接拒绝，所以**必须先 remove 再 add**，我们省不掉。

更重要的是：官方**没有任何字节校验**，它只信任 pnpm 退出码和 manifest 版本号。我们额外做的暂存核验、装后逐文件比对、真实 Loader 命名空间核验，在官方那里没有对应实现——**它的快来自不校验**，没有可抄的加速点。

## 这一版只做拆分

`executionMs` 现在被拆成三段，每个插件都能看到：

| 字段 | 含义 |
| --- | --- |
| `verifyBeforeMs` | 我们自己的安装前校验（含隔离代际的多次完整解析） |
| `hostMs` | 官方管理器从首次到末次调用：`pnpm remove` + `pnpm add` + 卸载/重载 |
| `verifyAfterMs` | 我们的装后核验（逐文件比对、Host 行、实际运行代际） |

三者之和等于该项 `ms`。面板展开某一行即可看到，历史记录与诊断报告同样保留。

实现上只加时间点：所有官方管理器调用经 `service.hostStep()` 记录边界，判据、顺序和回滚行为一行未改。

## 验证

- 全量回归 **489 项：488 通过、1 项未通过**，未通过仍是本机 Windows Restart Manager 锁探针返回代码 29（环境问题，与本次无关）。
- 新增断言：三段之和等于该项 `ms`，内部标记不落盘。

## 限制

- 还没有在真实批次上采到三段数值，因此「到底是宿主还是我们的校验占大头」尚未确定。
- 没有改任何校验逻辑；是否做校验记忆化，要等这次数据出来再决定。
