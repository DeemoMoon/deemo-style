# ui-style.modules

`../ui-style.ts` 的实现代码。仓库入口仍是 `extensions/ui-style.ts`（三种加载方式三选一：
`settings.json` 的 `extensions` 直挂本文件、`pi install` 本包、或用 `scripts/sync-to-live.sh`
复制映射为 `<agent-dir>/extensions/deemo-style/index.ts`；pi 只认 `extensions/*.ts` 和
`extensions/<dir>/index.ts`；本目录**故意**没有 `index.ts` / `package.json`，
所以不会被当成第二个扩展加载）。

## 结构

共享层是 19 个**平级模块**：`ansi.ts`（控制序列）、`motion.ts`（扫光、选帧与节拍）、`theme.ts`（视觉原料 + 开关）、
`theme-palette.ts`（统一色板注入）、
`block-clock.ts`（块时钟）、`block-header.ts`（共享块标题视图）、`tool-target.ts`（工具目标取数）、
`text-preview.ts`（预览与取尾）、`connector-text.ts`（连接符拼行）、`text-selection.ts`（弹窗内选区）、
`text.ts`（数字/时长/Token/结果文本格式化）、`content-version.ts`（缓存键）、`content-window.ts`（统一块内容窗口）、`tail.ts`（按宽度缓存与尾窗）、
`path-text.ts`（路径显示与字面解析）、`prototype-patch.ts`（补丁槽位接缝）、`compaction-state.ts`（压缩原因与文案）、`pi-shapes.ts`（外部契约镜像）、`pi-host.ts`（pi 私有运行时接缝）。**本目录没有 barrel**（原 `core.ts` 已删）：消费者直接
import 需要的那一个，import 语句本身就是「我要哪一层」的说明书，`export *` 的同名静默遮蔽
也就不存在了。

| 文件 | 内容 |
|---|---|
| `ansi.ts` | **ANSI / 控制字符层**：`stripAnsi`（只剥 ESC 序列）/ `cleanText`（剥完再归一换行、展开制表符、删 C0 控制字符）/ `hasVisibleText`（剥后是否还有非空白）/ `stripBackgroundSgr`（只剥背景色参数，保留前景/OSC/宽度）/ `stripBom`；`SGR_SEQUENCE_SOURCE` 供高亮在 SGR 后补反相拼接。拼这些正则的**源码片段**（`OSC_CSI_SOURCE` / `ANSI_SEQUENCE` / `CONTROL_CHARS`）是模块私有的，全仓只此一份；`LEADING_CONTROL` / `LEADING_SPACES` 仍导出，因为两个渲染模块要按同一个口径切「行首控制序列 + 缩进」。纯字符串、零依赖 |
| `theme.ts` | `FEATURES` 开关、对齐系统、配色/图标常量、`⎿` 连接符、颜色基元（`sgr` / `fg24` / `mixRgb` / `perCharGradient`）；`contentWidthOf()`（块正文宽度唯一出处）。**不含**补丁机制（`prototype-patch.ts`）与扫光/节拍（`motion.ts`）；把 pi `Theme` 拼成 Markdown 主题的渲染适配在 `markdown-theme.ts` |
| `theme-palette.ts` | **统一色板注入**：`applyThemePalette(theme)` / `restoreThemePalette()` 把新色板写进/还原 pi `Theme` 的 `fgAnsi`/`bgAnsi` token（主色、唯一灰、状态三色、`md*`、`userMessageText/Bg`）；`setupThemePalette(pi)` 把它接到 `session_start` 注入 / `session_shutdown` 还原，由独立 `FEATURES.themePalette` 控制（与用户消息样式解耦）。用户金是唯一深/浅双值色（`userColorFor(theme.appearance)`；其余 token 单值）；复用 `patchMapSlots` 槽位记账，旧主题 token 表**只用 `WeakRef` 记账**（不用定时器或 `FinalizationRegistry`），丢弃的 Map 可回收、存活的多 Theme 实例逐个还原；token 清单由 `themePaletteFgTokens` / `themePaletteBgTokens` 的键派生，`refreshThemePalette` 只在 token 表（`fgAnsi`/`bgAnsi`，随 Theme 实例一起新建）变化时重写——pi 的 `ui.theme` 是稳定代理，换主题时对象不变，按它判重会漏刷 |
| `block-clock.ts` | **块时钟**：`BlockClock` / `getTimerState`（只存时间戳，耗时渲染时现算；`TimerState` 为内部别名）、`touchClock`（幂等打点）、`clockElapsedMs` / `clockText` / `execClockText` / `liveClockText`（首帧阈值 + 定格）、`liveTitle` / `blockTitle`（统一块标题） |
| `block-header.ts` | **共享块标题视图**：`BlockHeaderView`（带缓存，每帧现取耗时/行数，running 时整行扫光）、`layoutBlockHeader`（决定标题片段、错误标记和可点击入口是否放得下）、`blockHeaderLine`（按布局拼行、不改类别色）。工具 target 不在标题重复，而由内容窗口渲染 |
| `tool-target.ts` | **工具 target 取数（纯逻辑）**：`toolTarget`（按工具名 + args 取路径 / 命令首行 / pattern，未知工具回退首个非空字符串参数，web 显式不给 target）、`isPathTarget`（进度行等已提取 target 复用的路径/文本判定）、`targetText`（路径 home 缩写 + 左省略保末尾、自由文本折叠空白 + 右截断，用于 `⎿` 内容首部）、`toolDisplayName`（已知工具的统一显示名，未知工具保留原名）、`toolAccent` / `isCoreTool`（内置工具族 vs 注册工具族） |
| `text-preview.ts` | **纯文本处理**：`takeTail`（字符/字节、按行/按 SGR/代理对对齐）、`normalizeNewlines` / `oneLine` / `shortenTail` / `countTextLines` |
| `connector-text.ts` | **⎿ 连接符拼行**：`connectorLines` 按宽度换行或截断，拼缩进、连接符和可选 hang 前缀 |
| `text.ts` | 数字/时长格式化（`formatDuration` / `formatPanelDuration` / `formatTokens` / `trimZero`）、上下文占用缓存（`contextUsageCached`）、`promptTokens` / `cacheHitRateFromTotals`、工具输出取文本（`resultOutput` + 按对象缓存）、宽度与 LRU 工具（`fitToWidth` / `lruGet` / `lruSet` / `truncateBold`）、`setText`。**不含**预览/取尾、块时钟、连接符拼行（已拆） |
| `content-version.ts` | 内容版本号（缓存键用）：`textVersion()` 用 (长度 + 64 位内容哈希) 做键的**有界 LRU**，任意位置等长改写都换号、不依赖字符串对象身份、不存全文；`newContentVersion()` 是模块内部自增源 |
| `content-window.ts` | 统一块内容窗口纯函数：运行尾 4；完成态隐藏时顶部提示 + 3 尾行；无隐藏不提示；展开全文；隐藏计数按 visual rows。`contentWindowTailRows` 只从尾部按需收集运行态可视行（不为前部无用源行做样式与折行），结果与整窗 `running` 口径逐行等价 |
| `tail.ts` | `CachedView`（按宽度缓存 + 统一截宽，`cacheKey(now)` 与渲染共用一帧时间）与 `WidthKeyCache`（宽度+签名→行）；窗口策略已统一留在 `content-window.ts` |
| `text-selection.ts` | **弹窗与输入框共用的选区工具**：切片剥色、`highlightColumnRange` 列区间反显高亮、鼠标坐标映射等纯函数 + 共用的 `OverlaySelector` 鼠标选区状态机（`press` capture、`drag` 边缘自动滚动、`release` 自动复制与底栏反馈、`reset`）；只读自身行与几何回调，不碰底层屏幕 |
| `path-text.ts` | 路径显示（`shortenPathLine` 等）：目录太长时从左侧砍、保住末尾项目名；`resolvePiLocalPath` 按宿主规则解析字面路径（展开 `~`、`file://` 与 Windows Git Bash / WSL / Cygwin 盘符写法，不检查文件存在性，也不尝试替代拼法），历史链接和 `edit` 预览共用；显示的大小写判断复用 `resource-patterns.ts` |
| `prototype-patch.ts` | **补丁槽位接缝**：`patchPrototypeSlots`/`unpatchPrototypeSlots`/`prototypeOriginal`（原型方法或共享对象上的字段，如 `theme.selectList.selectedText`）与 `patchMapSlots`/`unpatchMapSlots`（Map 条目，如主题 `fgAnsi`/`bgAnsi` 的 token）。幂等、只恢复仍归我们所有的、任何路径都清账；原值对 Map 记在模块级 WeakMap（不污染 token 表）。时序仍由 `lifecycle.ts` 管 |
| `compaction-state.ts` | **压缩原因**（`manual` / `threshold` / `overflow`）这个会话级可变状态 + 按原因区分的文案：压缩摘要块在事件里写、输入框 Loader 指示器补丁读（Loader 拿不到结构化 reason）。以前住在 `text.ts` 的「统一动画节拍」一节下面，与节拍无关 |
| `pi-shapes.ts` | **pi 的形状镜像（适配器层）**：`ContextUsageLike` / `UsageLike` / `ThinkingContentLike` / `InfoMessageLike` / `ToolRenderContextLike` / `ToolResultLike` / `RenderResultOptionsLike`，以及 `isRecord`（外部展示数据校验）与 `hiddenLinesHint`（折叠提示的唯一句式 `… 还有 N 行（{键位} 展开）`；内部 `resolveKeyHint` 优先用渲染上下文给的 keyHint，没有才退回包里的实现，内部 `expandKey` 提供默认键位回退）。只描述外部契约，**不 import 任何业务模块** |
| `pi-host.ts` | **pi 私有运行时接缝与能力计划**：集中保存内置组件原型、私有实例字段、pi-tui 布局树、Theme token Map、Loader / Editor 内部字段的窄形状和 accessor；提供静态能力探测与 `required` / `enhanced` / `optional` 分级的 feature 安装计划；`systemPromptOptions` / `hostSettings` 也在这里读取；`resolveInstalledExtensionEntries` 封装启动页的只读包解析，与能力计划共享跳过安装的能力探测；编辑器选区编辑事务 `applyEditorSelectionEdit` 与仅认 Pi 真实 `pastes` 记录的长粘贴占位符解析 `editorPasteSpans` 也集中在这里。不承载 UI 业务规则，也不把私有实现伪装成稳定公有 API |
| `motion.ts` | **动画层**，数分三类：**节拍**（`ANIMATION_TICK_MS`，唯一旋钮 + `subscribeAnimationTick` 的单例定时器）、**缓存粒度**（`SIGNATURE_TICK_MS` = 节拍、`SIGNATURE_TICK_FAST_MS` = 节拍 ÷2，不许出现第三个数）、**观感参数**（扫光周期、思考快照节拍、月相/呼吸/螺旋彗星/双列沙漏及其两阶段色/四列微波/循环箭头）。另有标题扫光族（`shimmerPosition` / `shimmerFrame` / `shimmerText` + SGR 量化缓存），固定周期标记和扫光按时间选帧；沙漏的字形和阶段色同帧选取；`createSpeedWave()` 为信息条实例保留相位与速率，变速从当前相位继续。不为单个动画新开定时器 |
| `panels.ts` | **工具配置与注册**：本地及 web 工具、未知兜底；write 取被写入内容、edit 提供异步 diff、web 取 query/URL。这里不再决定调用区和结果区如何分工 |
| `panel-views.ts` | **工具块正文视图**：`ToolBodyView` 负责 `⎿` 连接符、光标与样式（含目标/状态行逐行着色、预格式化行模式与节拍刷新）；`ls` 展开为包含路径和结果的圆角虚线框（500 源行 / 800 可视行预算）；`HeaderBodyView` 负责组合标题与正文 |
| `panel-kit.ts` | **普通工具块生命周期**：`createToolPanel` 负责目标、计时、调用区/结果区、空态与行数。运行时调用区挂载正文，partial 只更新同一个窗口；完成时结果区接管。折叠 partial 只清洗尾部 8 Ki 字符，行窗口交给 `content-window.ts` |
| `subagent-data.ts` | 单子代理**数据层**：progress/result 形状与运行期校验、标题/状态标记/阶段状态行/底行/候选摘要纯函数；只接受单代理 details，旧并行/链式形状退回文本 |
| `summary-blocks.ts` | **压缩摘要 / 分支摘要块**（原型补丁）：统一图标 + 标题色按块区分（压缩 `PALETTE_COMPACTION`、分支摘要 `PALETTE_SUMMARY`）+ `⎿` 统一 4 行内容窗口 + 全文展开；压缩标题带可信的 before/after token 与减少百分比，另有压缩中指示（widget，「压缩中 + 扫光 + 耗时」，提示用警告色） |
| `subagent-block.ts` | 单子代理行拼装：暗黄「任务」（默认 2 行预览 + `hiddenLinesHint` 提示，展开全文）、统一正文窗口与底行连接符（`useFirst`：无 task 时正文首行用 `⎿`，有 task 时首行连接符归任务行）；任务与正文分别由标题/结果视图组合 |
| `result-overlay.ts` | 共享只读结果弹窗（鼠标/键盘/滚轮、会话及失败清理）；组件尺寸随终端实时缩放（内容宽 28–100，宽度/高度用 getter 夹在可用区域），打开时经 `ui.onTerminalInput` 模态拦截框外左键与滚轮，放行框内拖拽、鼠标残片与 `Ctrl+C`，关闭/失败/`dispose()` 幂等释放监听与守卫；`isResultOverlayActive()` 让下层输入框/信息条/状态栏入口只认领不动作；入口通过现有 Widget 或 Footer 提供的公开 `TUI.mode` 确认鼠标路由 |
| `subagent-result-overlay.ts` | 单子代理结论 / 失败原因弹窗适配 |
| `codemode-display.ts` | `Codemode` 子调用进度适配：读取 Pi 推送的 `details.calls`，用共享正文窗口显示状态，已知工具沿用统一显示名，完成后交回最终结果 |
| `status-display.ts` | **结构化工具块共享状态层**：统一状态行对齐、状态符号/旋转节拍/配色、已知耗时和展开诊断，并通过 `ToolBodyView` 的预格式化行模式复用连接符与缓存；`createStatusPresentation` 统一标题摘要、结果入口与弹窗失败回退。Search / Fetch 只各自解释自己的数据契约 |
| `web-search-display.ts` | `web_search` 公开展示数据适配：读取 v1 展示数据 `SearchDetails`，映射引擎状态、首次出现顺序和最终交付结果 |
| `web-fetch-display.ts` | `web_fetch` 公开展示数据适配：读取 v1 展示数据 `FetchDetails`，映射逐 URL 状态、请求顺序、交付/失败/省略统计和最终交付正文 |
| `subagent-panel.ts` | **单子代理面板外壳**：标题（终态含「查看结果」入口）左端从块缩进 `UI_INDENT` 起排、与工具/思考块同族；有 task 时任务行占首行 `⎿`，无 task 时正文/候选/结论首个内容行带 `⎿`（整块仅一个首行连接符）；含暗黄任务预览/全文、运行中阶段/活动与底行视图、完成态结论/候选/worktree 与底行视图；点入口开只读弹窗、点其它位置就地切换任务与结论展开（复用 self shell 内展开同步）；并行/链式窗口与旧块缓存已删除 |
| `edit-preview.ts` | edit 工具的**执行中 diff 预览**：按 Pi 当前路径规则只读选择路径（原名优先，再尝试 NFD / 空格 / 引号 / `file://` 段变体；目录或断链不转去另一份文件）、精确/fuzzy 匹配、唯一命中/重叠检查、带行号 diff（`+` / `-` 行用成功 / 错误色）；独立成模块便于单测 |
| `render-stats.ts` | **助手消息的渲染行数统计**：按消息时间戳记账（有界 200 条）、同毫秒用仲裁序号取最新；读者是 `reading.ts`（整轮结束后要不要跳回回复开头）。拆出来是因为**读者在别的模块** |
| `thinking-preview.ts` | **思考块**：计时记录（`<timestamp>:<runIndex>`，上限 500）、折叠态预览视图（⎿ + 统一 4 行窗口 + 可选顶部提示，跨 `updateContent` 复用实例；按 `THINKING_REFRESH_MS`（150ms）slot 缓存快照：同 slot 累积、跨 slot 即使无 update 也刷新、结束态立即对齐；快照只保留尾部最近两段并截尾，正文缓存键不含标题扫光帧）、标题（思考中… / 思考 + 时钟 + 正文行数）；`applyThinkingHeaders` 把 pi 的单行标签换成这套，补丁本体仍在 `assistant.ts` |
| `assistant.ts` | 助手消息原型补丁：悬挂缩进 / 去背景 / 删围栏行 / 图标、**鼠标坐标换算（`mapMouseToRaw`）**、子块布局分析；用 pi-tui `Container.childLines.parts` 复用刚渲染的布局量高度
| `skill-banner.ts` | 技能调用横幅原型补丁：共享块标题（`图标 技能名 · N tok`，摘要色）+ 折叠正文（frontmatter 描述优先，最多 3 个 visual rows；有隐藏时提示 + 3 行，回退正文前 3 行）+ 展开态自有 Markdown 全文（无 `[skill]`）；`readSkillDescription` 按 location 缓存 |
| `bash-exec.ts` | `!` 内联命令的圆角框（原型补丁）：`ICON_BASH` + 内置工具族色，`!!` 用唯一灰；折叠 20 行 + 可选 1 行统一提示 |
| `user-message.ts` | 用户消息样式 + markdown 变换（加粗/图标/h3~h6 改写）；只管字形与缩进（原型补丁可逆），render 时用 `stripBackgroundSgr` 把行内背景剥掉兜底。主题 token 的改写已拆到 `theme-palette.ts` |
| `editor.ts` | 圆角输入框 + 输入符号 + 运行状态呼吸文案 + **正文鼠标划选**（逻辑行锚点/光标选区模型，capture 接管拖拽绕过整屏选区，松手 `copyText` 复制纯文本并保留反显，`Backspace`/`Delete` 删选区、可打印字符/粘贴替换，`Esc`/单击取消；外部 `setText` 清空选区；真实登记的长粘贴占位符原子处理（点击吸附边界、复制/替换展开原文、手写同形标记保持字面），空粘贴不替换选区；删除/替换/括号粘贴合并为单步原生 undo（undo 事务与粘贴记录由 `pi-host.ts` 集中处理），私有字段缺失退回原生；结果弹窗活跃时鼠标只认领不动作）：工作中、分支摘要「摘要生成中」、压缩的「压缩上下文中 / 自动压缩中 / 溢出压缩中」及自动重试「重试中」都共用亮黄 ↔ 暗紫动画（重试保留次数/倒计时，块标题仍由 `summary-blocks.ts` 按类别着色）；圆角框的 `borderColor` 由自己按档位算（`thinkingBorderRgb()`：off 默认 / minimal·low 青 / medium·high 黄 / xhigh·max 红），pi 写入的 7 档 ramp 被忽略；输入符号 `❯`/`⌘`(`/`)/`»`(`!`) 分别用用户色/主色/内置工具色（边框色与符号色互不影响，`!` 边框仍走 `bashMode`）；命令菜单选中箭头的 `selectList.selectedText` 是槽位补丁，编辑器实例替换时立即还原，`session_shutdown` 时清理 |
| `tps-estimator.ts` | **信息条输出估算**（纯状态机）：流式实报锚定计数，正文／思考／工具参数按字符类别估算新增，结束按实报落账；近期样本按模型校准（会话内有界缓存）。`TpsEstimator` 用近 3 秒窗口和共享节拍平滑实时速度，2 秒无输出冻结，整轮平均只累加可测消息的首末有效输出间隔与对应 token；首字延迟只记第一份 |
| `infobar.ts` | 输入框上方信息条：只适配消息与任务事件，优先显示完整输出计数，窄屏缩写；四列微波仅由本次 `~tok/s` 驱动（颜色 ≤60 橙、>60 且 ≤150 绿、>150 红），结束以整轮均速替换实时值；双列沙漏独立按任务耗时运行，每帧整格同色，最后一粒进入下半部才切琥珀黄、全部回到上半部才切暖橙；空闲回到暖橙色的上半部堆沙帧 `⠙⠋`（两列宽）；行首固定 Nerd Font `` 曲别针按钮（3 列点击热区，`handleMouse` 点击调用注入的 `openFiles(ctx)` 打开文件弹窗，不额外占行；结果弹窗活跃时鼠标只认领不动作） |
| `file-picker.ts` | **文件选择弹窗（分层浏览，无斜杠命令）**：曲别针 / `alt+o` 触发，每次用公开 `ctx.ui.custom` 新建实例（由 `picker-layout.ts` 提供居中动态宽高，`picker-list.ts` 提供共享列表/命中/紧凑排版）并从 `cwd` 只读当前一层目录（`readdir withFileTypes`、隐藏 `.git`、目录在前排序）；单击目录或文件只选中高亮、双击目录进入或双击文件插入并关闭（`Enter` 同双击），路径行 `当前[位置]：路径` 中可点击的 `[位置]`（`positionRange` 热区，点击打开盘符视图；Windows 异步探测实际盘符、只列盘符不列主目录，单击盘符切盘，再点 `[位置]` 或首行 `..` 返回；底栏不放 `[盘符]`）/底部左右两端对齐按钮（仅两个，不放三角符号）：左侧 `关闭(ESC)`、右侧 `插入所选(ENTER)`（文件与目录路径都插入，目录补末尾 `/`）；状态行删去固定操作提示、仅留已选项与范围计数，返回上一层由列表首行固定 `..(返回上一层)` 承担（单击/双击/Enter 返回，双击 `..` 只返回一层；底栏不再放 `[上一级]`）；滚轮每次移动高亮选中项 1 格并跟随滚动（与模型列表一致），底栏右侧显示 `i–j/N` 或 `共 N 项` 计数；顶部过滤输入框打字实时过滤当前层，方向键移高亮，`Esc`/`Ctrl+C` 关闭；插入用公开 `ctx.ui.pasteToEditor`（相对路径含空格加引号）；`buildPickerLayout` + `hitTestPicker` 纯函数保证渲染、实际紧凑降级与点击几何同源；未打开零目录扫描/零定时器，渲染按宽度与状态缓存并随缩放/查询/invalidate/dispose 失效；`dispose()` 作废在途请求并清空全部状态 |
| `picker-layout.ts` | **三弹窗共享动态布局与排版原语**（业务模块，不计入全局共享层）：`createPickerLayout` 返回 getter 式 `OverlayOptions`，模型/思考用 `row: "100%"` + 打开时锚定的底边留白与动态列夹取，文件居中动态宽高；统一宽度/高度/视口夹取与极窄极矮至少保留 1 行；`padInner` / `tailByWidth` / `pickerFrame` 保证可见宽度安全 |
| `picker-list.ts` | **三弹窗共享列表交互与紧凑排版**（业务模块，非全局共享层）：`PickerListState` 统一选中/滚动夹取、`PickerFilterCache` 按源与查询键缓存、搜索输入解码与退格、键盘导航及滚轮按放、`composePickerPanel` 按可用高度优先级裁剪（先保住列表至少 1 行）、`resolvePickerViewport` / `resolvePickerHit` 按实际渲染几何命中（隐藏按钮不命中） |
| `picker-coordinator.ts` | 三类选择弹窗共享的挂载逻辑：`togglePicker` 统一处理互斥、同入口重按、观察器订阅与注销；模型变更在途时只挡模型/思考入口并提示「模型切换中，请稍后重试」（关闭弹窗不提前解锁；同入口仍可关闭，文件选择不受影响），锁由 `model-selection.ts` 持有；原生入口按下由 `claimPickerPress` 认领；会话重置即使只有 `dispose()` 也能释放；终端尺寸统一读 `panel-chrome.ts` 的 `readTerminalSize` |
| `model-selection.ts` | **模型选择业务**：`ModelLike` / `modelKey` / `mergePickerModels` / `modelsFromContext`（状态栏弹窗与 `alt+i` 共用清单来源与去重）；会话内 `pi.setModel` 的唯一 runner `runModelChange` 与入口/提交的 `modelChangeBlock`：在途提示「模型切换中，请稍后重试」、正在生成提示「正在生成，等这一轮结束再切换」，保留拒绝/异常/迟到/reset 释放语义；待收敛的 `modelOverride` 仍留在各面板本地 |
| `picker-mouse.ts` | 终端输入适配：`scanOutsideLeftPresses` + `watchOutsideLeftClick` 只读观察 SGR/X10 鼠标按下，支持半包，跳过括号粘贴，按宿主实时矩形判断是否点在框外 |
| `model-picker.ts` | **状态栏模型选择列表**：点模型名在其上方弹出，清单与 `alt+i` 共用 `model-selection.ts`，使用 `picker-layout.ts` 的 `createPickerLayout`（`row: "100%"` + 打开时锚定的底边留白与动态列夹取，不写死绝对 `row`/`col`）；入口与提交经 `modelChangeBlock`，生成中/切换在途提示并拒绝新开或提交（同入口仍可关闭）；列表与 `alt+i` 同口径合并去重，当前模型 `●` 标绿并默认高亮可见；**顶部含 `搜索：` 输入框**（`filterPickerModels` 空格分词多关键词匹配 id/provider 实时过滤，搜索时高亮重置到首个匹配项）；共享 `picker-list.ts` 的选中/滚轮/键盘/命中/紧凑降级与过滤缓存；滚轮/`↑↓` 移动高亮并滚动、`Enter` 或单击切换（`choose` 注入调 `pi.setModel`，成功关窗、失败底行红字提示）；再点一次模型名 toggle、底栏右侧 `[关闭]` 按钮或 `Esc`/`Ctrl+C` 关闭（默认底行提示为 `点击切换`），并受 `picker-coordinator.ts` 互斥与点弹窗外自动关闭；`buildModelPickerLayout`/`hitTestModelPicker` 与实际渲染几何同源；无定时器与 `onTerminalInput` 拦截，关闭由宿主调用 `dispose()` 清空快照 |
| `thinking-picker.ts` | **状态栏思考等级选择列表**：点思考文字在其上方弹出，复用 `picker-layout.ts` 的 `row: "100%"` + 打开时锚定的底边留白与动态列夹取（不依赖 `model-picker.ts`）；档位取 `supportedThinkingLevels(ctx.model)`（委托 `@earendil-works/pi-ai/models` 公开实现，非推理/未知模型仅 `off`，与 `alt+i` 同口径），当前档位 `●` 标绿；入口与提交经 `modelChangeBlock`，生成中/切换在途提示并拒绝（同入口仍可关闭）；共享 `picker-list.ts` 的选中/滚轮/键盘/命中/紧凑降级；滚轮/`↑↓` 移高亮、单击或 `Enter` 调 `pi.setThinkingLevel` 并关窗（点当前档位直接关窗）；再点思考文字 toggle、底栏 `[关闭]` 或 `Esc`/`Ctrl+C` 关闭；`buildThinkingPickerLayout`/`hitTestThinkingPicker` 与实际渲染几何同源，无定时器，`dispose()` 清空档位快照 |
| `git-status-poller.ts` | **状态栏 git 状态轮询**：同步 `read(cwd)` 返回缓存值，过期时后台刷新；集中 TTL（4s）、失败退避（15s）、旧 cwd 迟到回调、in-flight 去重与 `dispose()`；不依赖 TUI / theme，通过注入 `exec` / `now` / `onUpdate` 测试 |
| `statusline.ts` | 输入框下方状态栏；**第一行两端对齐**：左为模型/思考/缓存（模型名有独立 `modelHitRange` 点击热区，`handleMouse` 上报状态栏行与模型名的屏幕绝对位置作为模型选择弹窗锚点），右为上下文百分比与色条；正常宽度优先留出至少 25 格色条，极窄时降级，不要求两端等宽；第二行左为会话名（`sessionHitRange` 点击原地改名：草稿状态机来自 `session-name.ts`（与 `alt+i` 共用，支持 CSI-u/括号粘贴），`windowSessionDraft` 按宽度窗口化，`tui.setFocus` 暂交焦点与归还，`Enter` 调 `pi.setSessionName` 立即刷新，`Esc`/`Ctrl+C`/失焦取消，`session_info_changed` 同步刷新）/git/目录，右为 `Skill(已载/启用)`（左对齐到 Ctx 文案起始列，两组互斥）。档位文字不上色，命中率只在 ≥90% 高亮，上下文百分比与色条同色；结果弹窗活跃时鼠标只认领不动作 |
| `skill-status.ts` | **状态栏与资源面板的共享技能证据**：从 Pi 格式的分支正文认已载，从系统提示认启用清单；状态栏右侧只数未载的启用项，`formatSkillCounts()` 拼 `Skill(已载/启用)`，已载取绿、未知写 `-`、双零隐藏 |
| `context-panel.ts` | **上下文占用面板**（`/context` 命令，只读浮层，内宽默认/上限 90、随终端可用宽度收缩）：Pi 已用估算与最近实报输入 + 16×9 网格 + 七类汇总 + 压缩预留/剩余 + 三列明细；事件接线到 `ContextCapture`，收到助手回复后用实报输入校准，压缩/切分支/切换会话清除旧快照；缩放时 `rebuild` 重排同一份模型不重新请求上下文 |
| `context-panel-view.ts` | 上下文面板**纯逻辑**：格子分配（最大余数）、占窗口百分比、Top 8 + 其余、明细最多三列（窄屏降 2/1 列）；窄屏上下堆叠、网格缩列距仍完整 16×9、汇总优先保住数字；支持估算/未知/未核实和可选 `upstream`；分类 key/颜色来自 `context-contract.ts` |
| `context-contract.ts` | **`/context` 分类契约**：`ContextCategoryKey`、七类展示顺序、中文标签（含 `upstream`）与分类颜色映射；snapshot / panel / view 共用同一出处 |
| `context-capture.ts` | **`/context` 捕获状态机**：`beginRequest` / `observeStreamUsage` / `completeMessage` / `view` / `reset`；集中模型匹配、原始 usage 读取、实报校准、partial 快照、失败消息与旧会话隔离 |
| `context-snapshot.ts` | 发送前请求快照解析（OpenAI Responses / Chat Completions / Anthropic；Responses 工具声明含顶层及 `additional_tools` / `tool_search_output` 输入项）、Magpie 口径估算、实报输入校准与 `upstream` 单列；分类顺序/标签来自 `context-contract.ts` |
| `resources-panel.ts` | **工具 / 技能 / 扩展 / MCP 面板**（`alt+r`，只读浮层）：快捷键、模型与浮窗外壳；证据读取交给 `resources-evidence.ts`，完整扩展名单不可取，不回退磁盘扫描 |
| `resources-evidence.ts` | **资源面板宿主证据 adapter**：`collectResourceEvidence(pi, ctx)` 读取分支、系统提示，核实 MCP 来源与扩展子集；宿主 API 异常时保留未知值；`McpToolSource` 类型归它所有 |
| `resources-panel-view.ts` | 资源面板**纯逻辑**：消费 `resources-evidence` 的证据，累计分支工具结果（含可核实的 Codemode 子调用）与 MCP 归属、技能列出启用与分支已载的并集并标绿已载项；标题靠左，明细相对标题缩进两格、MCP 工具再缩进两格，按组三列定宽排版（名称与次数间 1 空格、列间固定 2 空格）、窄屏降列，工具名截断时优先保住次数 |
| `levels.ts` | 思考档位（顺序 / 模型能力过滤直接委托 `@earendil-works/pi-ai/models` 的 `getSupportedThinkingLevels`，undefined / 非推理模型只有 `off`），状态栏、思考弹窗与信息面板共用；`thinkingBorderRgb()` 给出**输入框边框**的四档颜色（off 默认 / minimal·low 青 / medium·high 黄 / xhigh·max 红，用思考档位专用常量 `THINKING_BORDER_*`，不与状态三色共用），档位文字本身不上色 |
| `context-bar.ts` | 上下文色条（状态栏）+ 档位阈值 / 命中率文案（`renderContextBar` / `levelOf` / `hitRateText`，子代理底行也共用）；`LEVEL_COLORS` = 成功绿/警告橙/错误红（`PALETTE_OK/WARN/BAD`），占用率 <70/<90/≥90，**整条一色不渐变**；命中率只在 ≥90% 给成功绿高亮（`hitRateAccent()`，其余中性） |
| `session-name.ts` | **会话名单行编辑共享纯函数**（状态栏与 `alt+i` 共用）：`filterSessionNameInput`（剥 ANSI / 控制字符、压成单行）与 `stepSessionDraft`（对外 UTF-16 光标、内部按码点安全插删、支持增强键盘协议 CSI-u 与括号粘贴、提交/取消） |
| `session-stats.ts` | **会话统计口径**（token / 费用 / 缓存命中率 / 轮次 / 用时），状态栏与信息面板共用；`collectUsageByKind()` 把 `type:"usage"` 外部用量（如子代理 / cache_warm）按 kind 汇总；`createSessionStatsComputer()` / `createUsageByKindComputer()` 两个增量器（都额外校验末条，末条被就地改写立即生效） |
| `overlay.ts` | **overlay 面板基建**：外框（复用 `framePanel`）、滚动窗口（`clampScroll`）、导航键（`↑↓/jk`、`PgUp/PgDn`、`Home/End`、`g/G`、`Esc/q`，纯函数 `overlayNavAction`）、鼠标滚轮、宽度变化时 `rebuild(innerWidth)` 重排。**尺寸与定位统一在这里**：宽度按内容（或调用方固定内宽）并随终端实时夹取，高度按区域与终端行数实时夹取（极窄/极矮不越界）；位置在「终端顶部 ~ 输入框上边框」区域里居中再上移 2 行（相对定位：`margin` 圈区域 + `row:"50%"` + `offsetY`；区域由 `overlayRegion()` 在挂载时扫一帧 `getScreenLines()` 得到并锚定底部留白，缩放只重算 getter 不重复读屏）。调用方只给「标题 + 行 + 可选按键 + 可选固定内宽」 |
| `compat-check.ts` | **兼容性自检**（`alt+c`）：逐条探测实际使用的 pi 宿主 API——包导出（`Loader`/`estimateTokens`/`keyText`…）、实例 API（`pi.on`/`registerToolRenderer`/`registerCommand`…）、ctx 与 `sessionManager`、`ctx.ui.*`、主题 token 表；私有原型能力不重复定义，直接复用 `pi-host.ts` 的 `inspectHostCapabilities()` 与 feature 安装计划，并展示能力接缝和安装计划（`✔` 可用、`~` 降级、`✘` 阻塞、`—` 关闭）。实例字段（`contentContainer`/`childLines.parts`）构造函数才赋值，静态探不到，标为运行时未验证 |
| `info-panel.ts` | **会话信息面板**（`alt+i`）：带边框居中的 overlay；改会话名（与状态栏共用 `session-name.ts`，支持增强键盘协议 CSI-u、括号粘贴与双击全选）/ 模型（内联下拉 + fuzzy 过滤，清单与切换锁共用 `model-selection.ts`，生成中/切换在途拒绝）/ 思考强度，支持鼠标点击（行聚焦、点模型/思考的值展开下拉、`‹ ›` 快切、双击改名、点选下拉项、滚轮）；颜色全部走主题 token（`text`/`muted`/`dim`/`accent`/`borderMuted`），跟随终端配色，并显示创建（日期+时刻）/ 累计用时 / 轮次与条目 / **Git 分支（打开时 `git rev-parse` 一次）** / 目录 / **Token（输入=prompt 含缓存读/写、输出、总计=输入+输出）** / **缓存（命中/写入/命中率）** / 费用与**来源拆分（按 usage kind：代理 / 预热…）**；上下文构成与资源清单已拆到 `/context` 与 `alt+r`；模型与思考是内联下拉 |
| `info-panel-mouse.ts` | **鼠标命中分类**：`classifyPanelMouse(event, layout)` 把一次鼠标事件翻译成动作（滚动 / 转发给下拉 / 收下拉 / 快切 / 展开下拉 / 聚焦 / 改名 / 交还 pi）。坐标换算集中在这里：顶边框 +1、`framePanel` 的 "│ " 两列、下拉内边距 + 边框、箭头区按可见宽度、负坐标钳 0 |
| `info-panel-dropdown.ts` | **下拉的纯逻辑**：`dropdownItemsFor`（模型项 = `provider · 上下文窗口 · ⚡`；思考项 = 当前模型**支持**的档位 + 中文说明）、`filterDropdownItems`（走 pi-tui 的 `fuzzyFilter`，无匹配返回**空**而不是全量）、`preservedIndex`（过滤后落回同名项）、`dropdownCapacity`（可见行数随终端缩，最低 3）。不碰 `SelectList`、不碰组件状态 |
| `info-panel-view.ts` | 信息面板的**数据与纯渲染层**（从 info-panel.ts 拆出）：`createSessionInfoCollector()`（每个 panel 自己持有增量统计器）/ `buildSessionInfoRows` / `cellsLine` / `fieldRow`（参数已摃成 `FieldRowOptions`）/ `reconcileModel`（刚切模型的本地权威值收敛）/ 相关类型与常量；共享外框已移到 `panel-chrome.ts`，组件与交互仍在 `info-panel.ts` |
| `panel-chrome.ts` | **浮窗共享 chrome**：`FRAME_EXTRA` / `TERMINAL_MARGIN` / `ROW_PREFIX_WIDTH`、`ContentRow` 基础形状、`framePanel` / `edgePads` / `clampScroll` / `terminalInnerWidth`；定位策略仍在 `overlay.ts`（ADR-0004） |
| `markdown-theme.ts` | **Theme → MarkdownTheme 的渲染适配**（弹窗正文共用）：`fgToken`（`theme.fg` 的可选调用版，测试桩缺方法时不炸）、`markdownThemeFor`（token 与助手消息同一套；`highlightCode` 未初始化时退回无色原文）。不 import 任何业务模块 |
| `history-view.ts` | **历史问答视图的数据层与排版层**（纯逻辑，可单测）：`buildHistoryItems()`（分支条目 → 轮：一条 user 消息开一轮，助手正文按序并入，思考/工具只计数，累计该轮用量与耗时，压缩摘要单独成条；任何 user 之前的孤立 assistant 保留为未配对条目，保留正文/时间/用量但不占轮号与锚点）、`historyTraceLine()`（过程统计文案，历史视图将它放入分区线右侧，零值省略）、`capHistoryItems()`（最近 N 轮 + 丢掉的轮数，未配对条目不占上限名额）、`historyInnerWidth()`（跟终端走、上限 110）、`formatSpanShort()` / `turnTokenText()` / `formatTurnStamp()`（耗时、token、分层时间戳的纯格式）、`renderHistoryItems()`（Markdown 一次渲染 → 行 + 每轮锚点；分区线左组=轮次+时间、右组=耗时+token+过程统计，压缩摘要/未配对消息用虚线，折叠保持 5 行，窄终端按时间优先退化；问题照搬用户消息样式、回复带主色助手图标） |
| `command-labels.ts` | **`/` 命令菜单的中文描述**：`COMMAND_LABELS`（命令名 → 中文）+ `localizeCommandItems()`（保留 `<参数提示>`，只换描述；未收录名字原样返回）+ `setupCommandLabels()`（`session_start` 时用 `ctx.ui.addAutocompleteProvider` 叠一层，只在输入命令名时替换；带空格的参数补全透传） |
| `history-panel.ts` | **历史问答视图面板**（`alt+h` / `/history`）：取一次 `getBranch()` 快照 → 组模型 → 只读浮层；按会话目录解析文件链接，遵循 `markdown.showLinkUrls`；打开停末尾、`n/p` 跳轮、`a` 切换最近 60 轮与全部；正文与轮次位置共用最近一次排版，关掉即释放，无常驻部件 |
| `reading.ts` | 阅读辅助：整轮结束后把视口带回回复开头（读 `render-stats.ts` 的行数统计） |
| `resource-patterns.ts` | **资源匹配纯逻辑**：`isEnabledByPatterns`（`!glob` / `+path` / `-path`）、通配符编译缓存、`pathKey` 与 `CASE_INSENSITIVE_FS` 平台判断；不读文件系统、不 import theme |
| `resource-scan.ts` | **资源扫描（发现层）**：异步读盘、各级 `AGENTS.md`/`CLAUDE.md` 发现、技能树（含 SKILL.md frontmatter）与扩展目录。已安装包入口经 `pi-host.ts` 交给 Pi 包管理器解析，保留本地文件／目录命名，不缓存、不渲染、不加载扩展 |
| `resource-cache.ts` | **启动页资源缓存**：按 cwd 和项目可信状态复用 `lruGet`/`lruSet`（容量 3，读取也刷新顺序）+ in-flight 去重（`getStartupData` / `cachedStartupData` / `clearStartupCache`） |
| `startup-view.ts` | **启动页渲染**：logo、边框、上下文/技能/扩展三段清单（堆叠 / 内联两种布局）、`StartupHeader`。纯渲染，只吃数据 + 宽度 + 主题 |
| `startup.ts` | 启动页**生命周期**：`session_start` 时取缓存或触发扫描、把结果喂给 header、`reload` 时清缓存。扫描/缓存/渲染分别在 `resource-scan` / `resource-cache` / `startup-view` |
| `lifecycle.ts` | 原型补丁生命周期（加载 / session_start / session_shutdown）：安装失败时尽力清理半套槽位，保持 pi 原生行为 |
| `extension.ts` | 默认导出：按 `FEATURES` 注册一切 |

## 开关

`theme.ts` 顶部的 `FEATURES`（编在共享层里，各模块直接 import）：把一个块改成 `false` 就整块停用（不用删代码）。
原型补丁类的块关闭后由 `extension.ts` 按 `FEATURES` 与 `pi-host.ts` 能力计划决定是否安装，并由生命周期负责 `unpatch`；安装失败会尽力清理半套槽位，`/reload` 后不会残留旧闭包。

### 测试面：哪些导出允许「只被测试引用」

本仓库的测试直接调纯函数，所以有一批导出**只被测试引用**。这是刻意的，
但只在下面五种情况下成立：

1. **算法 / 纯函数 / 组件**：没有更高层的入口能同样精确地观测到它——`tailByBytes` 的 UTF-8
   字节算术、`progressRows` 的阶段/活动行、`ResultOverlay` 的滚轮行为。绕到渲染层去
   断言只会变成间接验证。
2. **契约常量**：图标、配色、窗口行数、文案。判据是**唯一出处**：测试断言的是「对外承诺的
   那个值」。**重复常量不算**——两个地方各写一份同样的字符串，那本来就该合并成一个出处
   （`COMPACTION_TEXT` 就是这样被删掉的）。
3. **参照实现（oracle）**：`computeSessionStats` / `collectUsageByKind` 是
   增量版或 pi `estimateTokens()` 的对照实现，生产不调用，测试拿它当基准逐条比对；
   `messageChars` 已随旧投影删除移到 `tests/context-oracle.ts`。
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
- `tests/static-check.mjs`：检查缺失或未使用的 import、循环依赖、文档计数与模块清单、颜色字面量唯一出处。

`tests/run.sh` 默认把 `tsc` 类型错误当阻塞（`UI_STYLE_TSC_FATAL=0` 可放宽为仅提示）；`UI_STYLE_TSC_STRICT=1` 要求 `tsc` 与 `@types/node` 都存在并额外开启 `--strict`，缺任一或类型错误都直接失败；测试文件必须实际执行（未看到 `tests N` 计数也失败）。当前基线与测试只面向最新版 Pi（1.12.0）。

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
5. `subagent-panel.ts`：通过 `subagent-data.ts` 校验 `subagent-foreground` 的单代理 `details`。
   `renderResult` 读取进度（`status` / `phase` / 当前与最近操作）或终态（`status` / `output` / `reason` / 候选提交），
   两者都可能带模型、思考档与 usage。`renderCall` 从 args 读取 role 与任务；旧版或未知 details 不当作结构化进度。
6. `statusline.ts`：`footerData.getGitBranch()` / `getExtensionStatuses()`，
   `sessionManager.getBranch()` / `getLeafId()`。

## 设计要点（别改回去）

- **块计时没有自己的定时器**：`BlockClock` 只存 `startedAt`/`endedAt`；耗时在已有的渲染帧里现算。不要为单个块轮询重建组件树。
- **回放不伪造耗时**：历史块没有本地时间戳（思考块 `unknown`、工具块用
  `toolResult.durationMs`）；`!` 回放时时钟只跨一帧，`execClockText` 会当成
  无数据（`MIN_EXEC_CLOCK_MS`）。
- **帧计算不持有定时器**：标题扫光、工作中月相/呼吸和状态标记按时间算帧。
  `motion.ts` 管共享的 `ANIMATION_TICK_MS`（100ms）、观感参数和缓存粒度；缓存粒度为节拍或其一半。
  缓存换帧不主动触发渲染，视图使用宿主、工具更新和现有节拍带来的重绘；实际帧率不等于打点频率。
- **每帧都要缓存**：pi 的 ScrollView 无视口裁剪，`requestRender` 会重渲染整个
  transcript，所以每个自绘组件都走 `CachedView` / 宽度缓存。
- **绝不输出超宽行**：所有行最后都过 `truncateToWidth`（`CachedView` 统一做）；
  pi 遇到宽于终端的行会直接报错停掉 TUI。
- **对齐只有两个数字**：`MESSAGE_ICON_WIDTH` / `BLOCK_INDENT_WIDTH`，其余
  （`GUTTER` / `UI_INDENT` / `CHROME_PAD`）由 `theme.ts` 派生，`PROMPT_WIDTH` 在 `editor.ts` 按同一套对齐数派生。
