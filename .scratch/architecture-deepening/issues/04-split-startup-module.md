# 04: startup 拆成 视图 / 扫描 / 缓存 三块（C5）

**What to build:** 启动页模块同时是三件东西：一块整屏渲染、两个其它模块（状态栏、信息面板）的数据服务、以及两套互不相同的缓存策略（按 cwd 缓存 vs MCP 每次现读，因为 `/mcp` 会直接写文件）。拆开之后，改启动页样式不必读扫描逻辑，扫描失败也不必碰渲染代码。执行顺序按 缓存 → 扫描 → 视图（从叶子往里），每步都跑绿再走下一步。

**Blocked by:** None (can start immediately)

Status: done
Category: enhancement
**Done:** 2026-12-12 · 见本次提交（`startup.ts` 1089 → 65 行；207 用例全绿）

## Comments

按「cache → scan → view」的顺序分三步搬，每步跑绿再走下一步：

- `resource-scan.ts`（641 行）：fs 小工具、settings 规则（`isEnabledByPatterns`）、上下文文件发现、技能树、扩展目录、mcp.json。只发现，不缓存不渲染。
- `resource-cache.ts`（122 行）：真 LRU + in-flight 去重（`getStartupData` / `cachedStartupData` / `clearStartupCache`）+ 两个对外数据源（`collectSkillEntries` / `collectSessionResources`）。**MCP 每次现读**这条策略从原来「和缓存混在一个函数里」变成了模块文档里的一句显式约定。
- `startup-view.ts`（304 行）：logo/边框/三段清单/两种布局 + `StartupHeader`，纯渲染。
- `startup.ts`（65 行）：只剩生命周期接线。

判据与取舍：`StartupHeader` 跟着渲染走（它是视图）；缓存的两个 Map 不再对外暴露，改为 `cachedStartupData` / `clearStartupCache` 三个窄函数，`setupStartupHeader` 不再直接摸 Map。

行为零变化：38 个模块、206 用例全绿、static-check 与 `tsc`（默认 / `--strict`）通过。

- [x] 按 cwd 缓存与 in-flight 去重自成一块，且能单独测（命中、过期、并发去重、失败重试）—— 评审指出当时只换了 import 没加用例，已补一条：并发只扫一次 / 命中复用同一份 / force 真重扫 / clear 后不再返回旧数据；失败重试仍靠 `getStartupData` 的 catch 分支，无独立用例（扫描失败需要真实 fs 故障，未构造）
- [x] 资源扫描（settings 规则 / 技能 / 扩展 / MCP）自成一块，MCP「每次现读」这条策略在模块接口上说清楚，不再和缓存混在一个函数里
- [x] 启动页渲染自成一块（纯字符串拼装，只吃数据形状，不依赖上面两块）
- [x] 原模块只剩启动页的生命周期接线；对外入口不变
- [x] 行为不变：启动页与信息面板「加载」区渲染与原来一致；扫描失败仍保留上一次清单
- [x] 既有用例全绿，static-check 与 `tsc`（默认 + `--strict`）通过
- [x] CHANGELOG 记一条