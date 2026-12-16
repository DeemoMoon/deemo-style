# ui-style.modules

`../ui-style.ts` 的实现代码。入口仍是 `extensions/ui-style.ts`（pi 只认
`extensions/*.ts` 和 `extensions/<dir>/index.ts`；本目录**故意**没有
`index.ts` / `package.json`，所以不会被当成第二个扩展加载）。

## 结构

共享层是 18 个**平级模块**：`ansi.ts`（控制序列）、`motion.ts`（扫光 + 节拍）、`theme.ts`（视觉原料 + 开关）、
`theme-palette.ts`（统一色板注入）、
`block-clock.ts`（块时钟）、`block-header.ts`（共享块标题视图）、`tool-target.ts`（标题目标取数）、
`text-preview.ts`（预览与取尾）、`connector-text.ts`（连接符拼行）、
`text.ts`（数字/时长/Token/结果文本格式化）、`content-version.ts`（缓存键）、`content-window.ts`（统一块内容窗口）、`tail.ts`（按宽度缓存与尾窗）、
`path-text.ts`（路径显示）、`prototype-patch.ts`（补丁槽位接缝）、`compaction-state.ts`（压缩原因与文案）、`pi-shapes.ts`（外部契约镜像）、`pi-host.ts`（pi 私有运行时接缝）。**本目录没有 barrel**（原 `core.ts` 已删）：消费者直接
import 需要的那一个，import 语句本身就是「我要哪一层」的说明书，`export *` 的同名静默遮蔽
也就不存在了。

| 文件 | 内容 |
|---|---|
| `ansi.ts` | **ANSI / 控制字符层**：`stripAnsi`（只剥 ESC 序列）/ `cleanText`（剥完再归一换行、展开制表符、删 C0 控制字符）/ `hasVisibleText`（剥后是否还有非空白）/ `stripBackgroundSgr`（只剥背景色参数，保留前景/OSC/宽度）/ `stripBom`。拼这些正则的**源码片段**（`OSC_CSI_SOURCE` / `ANSI_SEQUENCE` / `CONTROL_CHARS`）是模块私有的，全仓只此一份；`LEADING_CONTROL` / `LEADING_SPACES` 仍导出，因为两个渲染模块要按同一个口径切「行首控制序列 + 缩进」。纯字符串、零依赖 |
| `theme.ts` | `FEATURES` 开关、对齐系统、配色/图标常量、`⎿` 连接符、颜色基元（`sgr` / `fg24` / `mixRgb` / `perCharGradient`）；`contentWidthOf()`（块正文宽度唯一出处）。**不含**补丁机制（`prototype-patch.ts`）与扫光/节拍（`motion.ts`）；把 pi `Theme` 拼成 Markdown 主题的渲染适配在 `markdown-theme.ts` |
| `theme-palette.ts` | **统一色板注入**：`applyThemePalette(theme)` / `restoreThemePalette()` 把新色板写进/还原 pi `Theme` 的 `fgAnsi`/`bgAnsi` token（主色、唯一灰、状态三色、`md*`、`userMessageText/Bg`）；`setupThemePalette(pi)` 把它接到 `session_start` 注入 / `session_shutdown` 还原，由独立 `FEATURES.themePalette` 控制（与用户消息样式解耦）。用户金是唯一深/浅双值色（`userColorFor(theme.appearance)`；其余 token 单值）；复用 `patchMapSlots` 槽位记账、多个 Theme 实例逐个还原；token 清单由 `themePaletteFgTokens` / `themePaletteBgTokens` 的键派生，`refreshThemePalette` 只在 token 表（`fgAnsi`/`bgAnsi`，随 Theme 实例一起新建）变化时重写——pi 的 `ui.theme` 是稳定代理，换主题时对象不变，按它判重会漏刷 |
| `block-clock.ts` | **块时钟**：`BlockClock` / `TimerState` / `getTimerState`（只存时间戳，耗时渲染时现算）、`touchClock`（幂等打点）、`clockElapsedMs` / `clockText` / `execClockText` / `liveClockText`（首帧阈值 + 定格）、`liveTitle` / `blockTitle`（统一块标题） |
| `block-header.ts` | **共享块标题视图**：`BlockHeaderView`（带缓存，每帧现取耗时/行数，running 时整行扫光）、`layoutBlockHeader`（决定标题片段、错误标记和可点击入口是否放得下）、`blockHeaderLine`（按布局拼行、不改类别色）。工具 target 不在标题重复，而由内容窗口渲染 |
| `tool-target.ts` | **工具 target 取数（纯逻辑）**：`toolTarget`（按工具名 + args 取路径 / 命令首行 / pattern，未知工具回退首个非空字符串参数，web 显式不给 target）、`targetText`（路径 home 缩写 + 左省略保末尾、自由文本折叠空白 + 右截断，用于 `⎿` 内容首部）、`toolDisplayName`（已知工具的统一显示名，未知工具保留原名）、`toolAccent` / `isCoreTool`（内置工具族 vs 注册工具族） |
| `text-preview.ts` | **纯文本处理**：`takeTail`（字符/字节、按行/按 SGR/代理对对齐）、`normalizeNewlines` / `oneLine` / `shortenTail` / `countTextLines` |
| `connector-text.ts` | **⎿ 连接符拼行**：`connectorLines` 按宽度换行或截断，拼缩进、连接符和可选 hang 前缀 |
| `text.ts` | 数字/时长格式化（`formatDuration` / `formatPanelDuration` / `formatTokens` / `trimZero`）、上下文占用缓存（`contextUsageCached`）、`promptTokens` / `cacheHitRateFromTotals`、工具输出取文本（`resultOutput` + 按对象缓存）、宽度与 LRU 工具（`fitToWidth` / `lruGet` / `lruSet` / `truncateBold`）、`setText`。**不含**预览/取尾、块时钟、连接符拼行（已拆） |
| `content-version.ts` | 内容版本号（缓存键用）：`textVersion()` 用 (长度 + 64 位内容哈希) 做键的**有界 LRU**，任意位置等长改写都换号、不依赖字符串对象身份、不存全文；`newContentVersion()` 与子代理 activity 版本共用自增源 |
| `content-window.ts` | 统一块内容窗口纯函数：运行尾 4；完成态隐藏时顶部提示 + 3 尾行；无隐藏不提示；展开全文；隐藏计数按 visual rows。 |
| `tail.ts` | `CachedView`（按宽度缓存 + 统一截宽，`cacheKey(now)` 与渲染共用一帧时间）与 `WidthKeyCache`（宽度+签名→行）；窗口策略已统一留在 `content-window.ts` |
| `path-text.ts` | 路径显示（`shortenPathLine` 等）：目录太长时从左侧砍、保住末尾项目名；原本就单独成模块 |
| `prototype-patch.ts` | **补丁槽位接缝**：`patchPrototypeSlots`/`unpatchPrototypeSlots`/`prototypeOriginal`（原型方法或共享对象上的字段，如 `theme.selectList.selectedText`）与 `patchMapSlots`/`unpatchMapSlots`（Map 条目，如主题 `fgAnsi`/`bgAnsi` 的 token）。幂等、只恢复仍归我们所有的、任何路径都清账；原值对 Map 记在模块级 WeakMap（不污染 token 表）。时序仍由 `lifecycle.ts` 管 |
| `compaction-state.ts` | **压缩原因**（`manual` / `threshold` / `overflow`）这个会话级可变状态 + 按原因区分的文案：压缩摘要块在事件里写、输入框 Loader 指示器补丁读（Loader 拿不到结构化 reason）。以前住在 `text.ts` 的「统一动画节拍」一节下面，与节拍无关 |
| `pi-shapes.ts` | **pi 的形状镜像（适配器层）**：`ContextUsageLike` / `UsageLike` / `ThinkingContentLike` / `InfoMessageLike` / `ToolRenderContextLike` / `ToolResultLike` / `RenderResultOptionsLike` / `KeyHintFn`，以及 `isRecord`（外部展示数据校验）、`resolveKeyHint`（优先用渲染上下文给的 keyHint，没有才退回包里的实现）、`expandKey` / `hiddenLinesHint`（折叠提示的唯一句式 `… 还有 N 行（{键位} 展开）`）。只描述外部契约，**不 import 任何业务模块** |
| `pi-host.ts` | **pi 私有运行时接缝与能力计划**：集中保存内置组件原型、私有实例字段、pi-tui 布局树、Theme token Map、Loader / Editor 内部字段的窄形状和 accessor；提供静态能力探测与 `required` / `enhanced` / `optional` 分级的 feature 安装计划；不承载 UI 业务规则，也不把私有实现伪装成稳定公有 API |
| `motion.ts` | **动画层**，数分三类：**节拍**（`ANIMATION_TICK_MS`，唯一旋钮 + `subscribeAnimationTick` 的单例定时器）、**缓存粒度**（`SIGNATURE_TICK_MS` = 节拍、`SIGNATURE_TICK_FAST_MS` = 节拍 ÷2，不许出现第三个数）、**观感参数**（扫光周期、思考快照节拍、月相/呼吸/沙漏）。另有标题扫光族（`shimmerPosition` / `shimmerFrame` / `shimmerText` + SGR 量化缓存），相位是纯函数，不新开定时器 |
| `panels.ts` | **工具配置与注册**：本地及 web 工具、未知兜底；write 取被写入内容、edit 提供异步 diff、web 取 query/URL。这里不再决定调用区和结果区如何分工 |
| `panel-views.ts` | **工具块正文视图**：`ToolBodyView` 负责 `⎿` 连接符、光标与样式（含目标/状态行逐行着色、预格式化行模式与节拍刷新）；`ls` 展开为包含路径和结果的圆角虚线框（500 源行 / 800 可视行预算）；`HeaderBodyView` 负责组合标题与正文 |
| `panel-kit.ts` | **普通工具块生命周期**：`createToolPanel` 负责目标、计时、调用区/结果区、空态与行数。运行时调用区挂载正文，partial 只更新同一个窗口；完成时结果区接管。折叠 partial 只清洗尾部 8 Ki 字符，行窗口交给 `content-window.ts` |
| `subagent-data.ts` | 子代理面板的**数据层**：details 形状、图标常量、纯函数（状态标记 / 耗时 / 底行 / 标题 / display items / 过程摘要），可单测；块缓存签名收 `now`（不读墙钟）（结论取头 `conclusionHead` 已移回 `text.ts`） |
| `summary-blocks.ts` | **压缩摘要 / 分支摘要块**（原型补丁）：统一图标 + 标题色按块区分（压缩 `PALETTE_COMPACTION`、分支摘要 `PALETTE_SUMMARY`）+ `⎿` 统一 4 行内容窗口 + 全文展开；压缩标题带可信的 before/after token 与减少百分比，另有压缩中指示（widget，「压缩中 + 扫光 + 耗时」，提示用警告色） |
| `subagent-block.ts` | **子代理块渲染**：`AgentBlockView`（块标题（注册工具色）→ 完整警告色「任务」前缀 → `content-window.ts` 的实时输出 / 结论 / 错误证据窗口 → 过程摘要 → 底行）与行拼装助手；单个/并行/链式共用，保留并行折叠态 3 行紧凑布局 |
| `result-overlay.ts` | 共享只读结果弹窗（鼠标/键盘/滚轮、会话及失败清理）；结构化 Search / Fetch 入口通过现有 Widget 或 Footer 提供的公开 `TUI.mode` 确认鼠标路由 |
| `subagent-result-overlay.ts` | 子代理结论与失败证据适配 |
| `codemode-display.ts` | `Codemode` 子调用进度适配：读取 Pi 推送的 `details.calls`，用共享正文窗口显示状态，已知工具沿用统一显示名，完成后交回最终结果 |
| `status-display.ts` | **结构化工具块共享状态层**：统一状态行对齐、状态符号/旋转节拍/配色、已知耗时和展开诊断，并通过 `ToolBodyView` 的预格式化行模式复用连接符与缓存；`createStatusPresentation` 统一标题摘要、结果入口与弹窗失败回退。Search / Fetch 只各自解释自己的数据契约 |
| `web-search-display.ts` | `web_search` 公开展示数据适配：读取 `SearchDetailsV1`，映射引擎状态、首次出现顺序和最终交付结果 |
| `web-fetch-display.ts` | `web_fetch` 公开展示数据适配：读取 `FetchDetailsV1`，映射逐 URL 状态、请求顺序、交付/失败/省略统计和最终交付正文 |
| `subagent-panel.ts` | **子代理面板外壳**：`HeaderView`（call 区标题+完成态任务）、单个模式共享的 `SingleCallWindow` / 底行视图、进度点与状态行、窗口选择（并行固定前 3 块 / 链式只看当前步）、块渲染缓存、渲染器注册；单个 partial 结果只更新调用区正文，不重复绘制 |
| `edit-preview.ts` | edit 工具的**执行中 diff 预览**：参数归一、与 pi edit 同语义的精确/fuzzy 匹配、唯一命中/重叠检查、unified diff（`+` / `-` 行用成功 / 错误色）；独立成模块便于单测 |
| `render-stats.ts` | **助手消息的渲染行数统计**：按消息时间戳记账（有界 200 条）、同毫秒用仲裁序号取最新；读者是 `reading.ts`（整轮结束后要不要跳回回复开头）。拆出来是因为**读者在别的模块** |
| `thinking-preview.ts` | **思考块**：计时记录（`<timestamp>:<runIndex>`，上限 500）、折叠态预览视图（⎿ + 统一 4 行窗口 + 可选顶部提示，跨 `updateContent` 复用实例）、标题（思考中… / 思考 + 时钟 + 正文行数）；`applyThinkingHeaders` 把 pi 的单行标签换成这套，补丁本体仍在 `assistant.ts` |
| `assistant.ts` | 助手消息原型补丁：悬挂缩进 / 去背景 / 删围栏行 / 图标、**鼠标坐标换算（`mapMouseToRaw`）**、子块布局分析；用 pi-tui `Container.childLines.parts` 复用刚渲染的布局量高度
| `skill-banner.ts` | 技能调用横幅原型补丁：共享块标题（`图标 技能名 · N tok`，摘要色）+ 折叠正文（frontmatter 描述优先，最多 3 个 visual rows；有隐藏时提示 + 3 行，回退正文前 3 行）+ 展开态自有 Markdown 全文（无 `[skill]`）；`readSkillDescription` 按 location 缓存 |
| `bash-exec.ts` | `!` 内联命令的圆角框（原型补丁）：`ICON_BASH` + 内置工具族色，`!!` 用唯一灰；折叠 20 行 + 可选 1 行统一提示 |
| `user-message.ts` | 用户消息样式 + markdown 变换（加粗/图标/h3~h6 改写）；只管字形与缩进（原型补丁可逆），render 时用 `stripBackgroundSgr` 把行内背景剥掉兜底。主题 token 的改写已拆到 `theme-palette.ts` |
| `editor.ts` | 圆角输入框 + 输入符号 + 运行状态呼吸文案：工作中、分支摘要「摘要生成中」、压缩的「压缩上下文中 / 自动压缩中 / 溢出压缩中」及自动重试「重试中」都共用亮黄 ↔ 暗紫动画（重试保留次数/倒计时，块标题仍由 `summary-blocks.ts` 按类别着色）；圆角框的 `borderColor` 由自己按档位算（`thinkingBorderRgb()`：off 默认 / low 青 / high 黄 / max 红），pi 写入的 7 档 ramp 被忽略；输入符号 `❯`/`⌘`(`/`)/`»`(`!`) 分别用用户色/主色/内置工具色（边框色与符号色互不影响，`!` 边框仍走 `bashMode`）；命令菜单选中箭头的 `selectList.selectedText` 是槽位补丁，编辑器实例替换时立即还原，`session_shutdown` 时清理 |
| `tps-estimator.ts` | **速度估算**（纯状态机）：流式中按 `已输出字符 × tokensPerChar` 估 tok/s、provider 给了真实 output 就取大；消息结束时用真实 output 算平均速度并校准 tokens/char（样本 <40 字符或没真实 output 不动，比例夹在 [0.12, 1.4]）；首字延迟**只记第一份**；实时速度跑够 0.5s 才显示，太快（<0.2s）不给平均速度。另有 `estimateContentChars`（文本/思考/工具参数，带总量闸门） |
| `infobar.ts` | 输入框上方信息条；速度图标 3 档字形**各配一色**（≤60 慢 = 警告橙 / 61~150 正常 = 成功绿 / ≥151 过快 = 错误红，与上下文阈值同一语言：绿正常、橙偏低、红过快/错误）；沙漏不上色 |
| `statusline.ts` | 输入框下方状态栏；**第一行左右两块等宽对称**（以左侧元信息宽度为标准）：左 = 模型/思考/缓存（贴左），右 = 上下文百分比 + 色条（贴右），中间留空；第二行会话名/git/目录 + `Skill(已载/启用/总)`（原第三行并入，技能只报计数不铺名字）。档位文字不上色，命中率只在 ≥90% 高亮，上下文百分比与色条同色 |
| `skill-status.ts` | **技能三态 + 状态栏计数**（纯逻辑 + 着色）：`disabled` 未启用 / `enabled` 启用（仅名+述）/ `loaded` 完全加载；`buildSkillStatuses()`（扫描清单 + 已载集合 → 三态，含「清单未到」与「清单外仍加载」两条兑底）/ `countSkillStates()`（三态 → `{loaded, enabled, total}`，`enabled` **不含已载**）/ `formatSkillCounts()`（`Skill(1/2/3)`，只给 loaded 上绿，未知写 `-`、真零回空串）/ `extractLoadedSkillNames()`（从 `<skill>` 块认出已载技能） |
| `context-panel.ts` | **上下文占用面板**（`/context` 命令，只读浮层，内宽默认 90、窄终端按列宽收缩）：16×9 占用网格（非零类至少占 1 格；与右侧汇总隔 3 列，行数与汇总齐平）+ 7 类汇总 + 压缩预留/剩余 + 按类明细；把细分来源归并成 7 类（`collectContextCategories`），精确取数：系统提示选项（分段/文件/技能）+ 工具清单 + 压缩设置；快捷键拿不到系统提示选项，故只开命令 |
| `context-panel-view.ts` | 上下文面板**纯逻辑**：格子分配（最大余数）、占窗口百分比、Top 8 + 其余、明细三列 |
| `resources-panel.ts` | **技能 / 扩展 / MCP 面板**（`alt+r`，只读浮层）：技能按已载/启用/未启用三组全列（已载显示正文大小、启用显示描述大小、未启用灰色无大小）、扩展与 MCP 仅在贡献工具时带工具数与声明大小；打开时取一次快照 |
| `resources-panel-view.ts` | 资源面板**纯逻辑**：三态分组与字母序、`<skill>` 块正文体量、扩展/MCP 工具归因与声明大小、按宽度换行 |
| `levels.ts` | 思考档位（顺序 / 模型能力过滤），状态栏与信息面板共用；`thinkingBorderRgb()` 给出**输入框边框**的四档颜色（off 默认 / minimal·low 青 / medium·high 黄 / xhigh·max 红，用思考档位专用常量 `THINKING_BORDER_*`，不与状态三色共用），档位文字本身不上色 |
| `context-bar.ts` | 上下文色条（状态栏）+ 档位阈值 / 命中率文案（`renderContextBar` / `levelOf` / `hitRateText`，子代理底行也共用）；`LEVEL_COLORS` = 成功绿/警告橙/错误红（`PALETTE_OK/WARN/BAD`），占用率 <70/<90/≥90，**整条一色不渐变**；命中率只在 ≥90% 给成功绿高亮（`hitRateAccent()`，其余中性） |
| `context-breakdown.ts` | **上下文构成拆分**（面板用，纯函数；`!!`/`excludeFromContext` 与 pi 一样不计入）：system 消息的 `sections`/`toolsAdded` + 投影消息按来源归类成 系统提示词 / 工具定义 / 项目上下文 / 技能 / 扩展 / 用户 / 助手 / 思考 / 工具调用 / 工具结果 / 图片；字符口径与 pi 的 `estimateTokens()` 一致，再按 `getContextUsage().tokens` 归一化 |
| `session-stats.ts` | **会话统计口径**（token / 费用 / 缓存命中率 / 轮次 / 用时），状态栏与信息面板共用；`collectUsageByKind()` 把 `type:"usage"` 外部用量（`pi.appendUsage` 的子代理 / cache_warm）按 kind 汇总；`createSessionStatsComputer()` / `createUsageByKindComputer()` 两个增量器（都额外校验末条，末条被就地改写立即生效） |
| `overlay.ts` | **overlay 面板基建**：外框（复用 `framePanel`）、滚动窗口（`clampScroll`）、导航键（`↑↓/jk`、`PgUp/PgDn`、`Home/End`、`g/G`、`Esc/q`，纯函数 `overlayNavAction`）、鼠标滚轮、宽度变化时 `rebuild(innerWidth)` 重排。**尺寸与定位统一在这里**：宽度按内容（或调用方固定内宽）、高度 `min(内容, 区域−2)`、位置在「终端顶部 ~ 输入框上边框」区域里居中再上移 2 行（相对定位：`margin` 圈区域 + `row:"50%"` + `offsetY`；区域由 `overlayRegion()` 扫一帧 `getScreenLines()` 得到）。调用方只给「标题 + 行 + 可选按键 + 可选固定内宽」 |
| `compat-check.ts` | **兼容性自检**（`alt+c`）：逐条探测扩展依赖的 pi 内部零件——包导出（`Loader`/`estimateTokens`/`keyText`…）、实例 API（`pi.on`/`registerToolRenderer`/`appendUsage`…）、ctx 与 `sessionManager`、`ctx.ui.*`、主题 token 表，以及原型补丁方法；同时展示 `pi-host.ts` 的能力接缝和 feature 安装计划（`✓` 可用、`~` 降级、`✗` 阻塞、`—` 关闭）。实例字段（`contentContainer`/`childLines.parts`）构造函数才赋值，静态探不到，标为运行时未验证 |
| `info-panel.ts` | **会话信息面板**（`alt+i`）：带边框居中的 overlay；改会话名 / 模型（下拉 + fuzzy 过滤）/ 思考强度，支持鼠标点击（行聚焦、点模型/思考的值展开下拉、`‹ ›` 快切、双击改名、点选下拉项、滚轮）；颜色全部走主题 token（`text`/`muted`/`dim`/`accent`/`borderMuted`），跟随终端配色，并显示创建（日期+时刻）/ 累计用时 / 轮次与条目 / **Git 分支（打开时 `git rev-parse` 一次）** / 目录 / **Token（输入=prompt 含缓存读/写、输出、总计=输入+输出）** / **缓存（命中/写入/命中率）** / 费用与**来源拆分（按 usage kind：代理 / 预热…）**；上下文构成与资源清单已拆到 `/context` 与 `alt+r`；模型与思考是内联下拉 |
| `info-panel-mouse.ts` | **鼠标命中分类**：`classifyPanelMouse(event, layout)` 把一次鼠标事件翻译成动作（滚动 / 转发给下拉 / 收下拉 / 快切 / 展开下拉 / 聚焦 / 改名 / 交还 pi）。坐标换算集中在这里：顶边框 +1、`framePanel` 的 "│ " 两列、下拉内边距 + 边框、箭头区按可见宽度、负坐标钳 0 |
| `info-panel-dropdown.ts` | **下拉的纯逻辑**：`dropdownItemsFor`（模型项 = `provider · 上下文窗口 · ⚡`；思考项 = 当前模型**支持**的档位 + 中文说明）、`filterDropdownItems`（走 pi-tui 的 `fuzzyFilter`，无匹配返回**空**而不是全量）、`preservedIndex`（过滤后落回同名项）、`dropdownCapacity`（可见行数随终端缩，最低 3）。不碰 `SelectList`、不碰组件状态 |
| `info-panel-view.ts` | 信息面板的**数据与纯渲染层**（从 info-panel.ts 拆出）：`collectSessionInfoView` / `buildSessionInfoRows` / `framePanel` / `cellsLine` / `fieldRow`（参数已摃成 `FieldRowOptions`）/ `reconcileModel`（刚切模型的本地权威值收敛）/ 相关类型与常量、模块级增量统计器；组件与交互仍在 `info-panel.ts` |
| `markdown-theme.ts` | **Theme → MarkdownTheme 的渲染适配**（弹窗正文共用）：`fgToken`（`theme.fg` 的可选调用版，测试桩缺方法时不炸）、`markdownThemeFor`（token 与助手消息同一套；`highlightCode` 未初始化时退回无色原文）。不 import 任何业务模块 |
| `history-view.ts` | **历史问答视图的数据层与排版层**（纯逻辑，可单测）：`buildHistoryItems()`（分支条目 → 轮：一条 user 消息开一轮，助手正文按序并入，思考/工具只计数，累计该轮用量与耗时，压缩摘要单独成条）、`historyTraceLine()`（痕迹行，0 段省略）、`capHistoryItems()`（最近 N 轮 + 丢掉的轮数）、`historyInnerWidth()`（跟终端走、上限 110）、`formatSpanShort()` / `turnTokenText()` / `formatTurnStamp()`（耗时、token、分层时间戳的纯格式）、`renderHistoryItems()`（Markdown 一次渲染 → 行 + 每轮锚点；分区线左组=轮次+时间、右组=耗时+token+工具次数，压缩摘要折叠保持 5 行，窄终端按时间优先退化；问题照搬用户消息样式、回复带主色助手图标） |
| `command-labels.ts` | **`/` 命令菜单的中文描述**：`COMMAND_LABELS`（命令名 → 中文）+ `localizeCommandItems()`（保留 `<参数提示>`，只换描述；未收录名字原样返回）+ `setupCommandLabels()`（`session_start` 时用 `ctx.ui.addAutocompleteProvider` 叠一层，只在输入命令名时替换；带空格的参数补全透传） |
| `history-panel.ts` | **历史问答视图面板**（`alt+h` / `/history`）：取一次 `getBranch()` 快照 → 组模型 → 只读浮层；打开停末尾、`n/p` 跳轮、`a` 取消 60 轮限制；关掉即释放，无常驻部件 |
| `reading.ts` | 阅读辅助：整轮结束后把视口带回回复开头（读 `render-stats.ts` 的行数统计） |
| `resource-scan.ts` | **资源扫描（发现层）**：异步读盘、`settings.json` 的 skills/extensions 规则（`isEnabledByPatterns`）、各级 `AGENTS.md`/`CLAUDE.md` 发现、技能树（含 SKILL.md frontmatter）、扩展目录、用户级/项目级 `mcp.json`。只发现，不缓存、不渲染 |
| `resource-cache.ts` | **资源缓存 + 两个对外数据源**：按 cwd 的真 LRU + in-flight 去重（`getStartupData` / `cachedStartupData` / `clearStartupCache`），以及状态栏/资源面板用的 `collectSkillEntries()` 与 `collectSessionResources()`（后者 MCP **每次现读**，因为 `/mcp` 会直接写回文件） |
| `startup-view.ts` | **启动页渲染**：logo、边框、上下文/技能/扩展三段清单（堆叠 / 内联两种布局）、`StartupHeader`。纯渲染，只吃数据 + 宽度 + 主题 |
| `startup.ts` | 启动页**生命周期**（65 行）：`session_start` 时取缓存或触发扫描、把结果喂给 header、`reload` 时清缓存。扫描/缓存/渲染分别在 `resource-scan` / `resource-cache` / `startup-view` |
| `lifecycle.ts` | 原型补丁生命周期（加载 / session_start / session_shutdown）：安装失败时尽力清理半套槽位，保持 pi 原生行为 |
| `extension.ts` | 默认导出：按 `FEATURES` 注册一切 |

## 开关

`theme.ts` 顶部的 `FEATURES`（编在共享层里，各模块直接 import）：把一个块改成 `false` 就整块停用（不用删代码）。
原型补丁类的块关闭后由 `extension.ts` 按 `FEATURES` 与 `pi-host.ts` 能力计划决定是否安装，并由生命周期负责 `unpatch`；安装失败会尽力清理半套槽位，`/reload` 后不会残留旧闭包。

### 测试面：哪些导出允许「只被测试引用」

本仓库的测试直接调纯函数，所以有一批导出**只被测试引用**（目前约 50 个）。这是刻意的，
但只在下面五种情况下成立：

1. **算法 / 纯函数 / 组件**：没有更高层的入口能同样精确地观测到它——`tailByBytes` 的 UTF-8
   字节算术、`windowedChildren` 的窗口选择、`ResultOverlay` 的滚轮行为。绕到渲染层去
   断言只会变成间接验证。
2. **契约常量**：图标、配色、窗口行数、文案。判据是**唯一出处**：测试断言的是「对外承诺的
   那个值」。**重复常量不算**——两个地方各写一份同样的字符串，那本来就该合并成一个出处
   （`COMPACTION_TEXT` 就是这样被删掉的）。
3. **参照实现（oracle）**：`computeSessionStats` / `collectUsageByKind` / `messageChars` 是
   增量版或 pi `estimateTokens()` 的对照实现，生产不调用，测试拿它当基准逐条比对。
4. **测试钩子**：`setOverlayUiForTest` 这种显式命名、只给测试用的注入点。
5. **patch 生命周期**：`patchSummaryStatusIndicators` / `unpatchSummaryStatusIndicators` 这类
   成对的函数，行为测试要分别驱动「打上」与「撤回」两半。

**不成立**的情况是：有更高层入口，却绕过它去断言内部步骤。新增导出时按这五条自检。

两条写测试时容易犯的：

- **断言写字面值**，不要用被验证的那个函数算期望（`includes(compactionLabel(...))` 这种同义反复，错了也不会红）。
- **搬动/删除模块后清掉注释与文档里的旧指代**。`startup.ts` 拆开后曾残留 10 处「见 startup.ts 的扫描缓存」；`core.ts` 删除后也有 4 处。注释里的模块名是导航指针，指错了比没有更糟。
反例（本轮清掉的）：`formatDateTime` 零调用；`COMPACTION_TEXT` 与 `compactionLabel()` 重复。

## 测试

```bash
bash tests/run.sh   # 在仓库根目录
```

测试在仓库根的 `tests/`（不随部署下发）。脚本会在临时目录里搭一个只含符号链接的
`node_modules`（指向 pi 自带的 `@earendil-works/pi-tui` / `jiti` / `pi-coding-agent`），
把 `extensions/` 与 `tests/` 拷进去后用 `node --test` 跑。不会改动 `~/.pi/agent`。

- `tests/pure.test.ts`：纯函数（格式化、折叠预览、ANSI 清洗、BlockClock…）。
- `tests/behavior.test.ts`：用 pi 自己的加载器（jiti）加载扩展，断言具体行为
  （OSC133 标记、thinking 折叠/展开、`!` 回放计时、edit 异步预览、极窄终端
  不输出超宽行、面板鼠标命中、超长行可视行封顶…）。
- `tests/static-check.mjs`：检查「用了别的模块导出却没 import」和「import 了但正文未使用」。

## 改 pi 内部实现时的注意点

这几个地方深度依赖 pi 的私有结构，`pi` 升级后优先检查：

1. `assistant.ts`：`contentContainer` / `childLines` / `thinkingVisibilityOverrides`
   / `outputPad` / `isStreaming` / `setHideThinkingBlock`，以及 render 里
   OSC133 标记的位置（`renderStyled` 有 try/catch 回退到原生渲染）。
2. `bash-exec.ts`：**完全替换**了 `BashExecutionComponent.updateDisplay`，
   并复用 `outputLines` / `status` / `exitCode` / `loader` / `truncationResult` /
   `fullOutputPath` / `colorKey`（失败时会退回 pi 自己的 `updateDisplay`）。
3. `skill-banner.ts`：`setPaddingX`（恒压 0）/ `setBgFn` / `expanded` / `skillBlock`
   （`name` / `location` / `content`）/ `markdownTheme`（展开态直接用它渲染全文）。
4. `panels.ts`：`renderShell: "self"` 的渲染上下文（`state` / `lastComponent` /
   `durationMs` / `invalidate()`）。
   **`renderCall` 拿不到 `details`**（只有 args），但运行窗口必须在 `renderCall` 阶段先挂载；partial 只更新共享状态，结束后结果区接管。普通工具的这套时序只在 `panel-kit.ts` 实现。
5. `subagent-panel.ts`：依赖 subagent 工具的 `details` 形状
   （`mode` / `results[].status|messages|usage|model|step|errorMessage`）。
   `renderResult` 的 partial 阶段才有这些数据；`renderCall` 只从 args 推标题。
6. `statusline.ts`：`footerData.getGitBranch()` / `getExtensionStatuses()`，
   `sessionManager.getBranch()` / `getLeafId()`。

## 设计要点（别改回去）

- **计时不用定时器**：`BlockClock` 只存 `startedAt`/`endedAt`，耗时在每次
  `render` 时现算，靠 pi 本来就有的帧（spinner 80ms / 信息条 200ms / bash
  partial result）带动。定时器方案会让 `updateDisplay()` 每 100ms 重建整棵
  组件树 + 全量重渲染 transcript，长会话明显卡顿，而且 pi 在某些路径不再回调
  `renderResult`，定时器停不下来。
- **回放不伪造耗时**：历史块没有本地时间戳（思考块 `unknown`、工具块用
  `toolResult.durationMs`）；`!` 回放时时钟只跨一帧，`execClockText` 会当成
  无数据（`MIN_EXEC_CLOCK_MS`）。
- **运行时动画全是纯函数**：标题扫光、工作中月相/呼吸都按“时间戳 + 位置”现算，不新开定时器。
  统一节拍与观感参数都在 `motion.ts`（`ANIMATION_TICK_MS` / `WORKING_INTERVAL_MS` /
  `BREATH_PERIOD_MS`）；缓存粒度只能是节拍或它的一半。**别把节拍调小**：它就是任务期间
  每秒全 transcript 重渲染的次数。
- **每帧都要缓存**：pi 的 ScrollView 无视口裁剪，`requestRender` 会重渲染整个
  transcript，所以每个自绘组件都走 `CachedView` / 宽度缓存。
- **绝不输出超宽行**：所有行最后都过 `truncateToWidth`（`CachedView` 统一做）；
  pi 遇到宽于终端的行会直接报错停掉 TUI。
- **对齐只有两个数字**：`MESSAGE_ICON_WIDTH` / `BLOCK_INDENT_WIDTH`，其余
  （`GUTTER` / `UI_INDENT` / `CHROME_PAD` / `PROMPT_WIDTH`）都是派生值。
