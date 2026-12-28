# Changelog

## [未发布]

- 状态栏第二行会话名支持点击原地编辑：点会话名直接打字修改，`Enter` 保存立即刷新并持久化到会话记录，`Esc`/`Ctrl+C` 取消，清空提交恢复默认未命名；改名后焦点自动归还输入框。草稿过滤/移动与 `alt+i` 改名共用 `session-name.ts`，支持增强键盘协议（CSI-u）、括号粘贴与码点安全处理。

- 输入框支持鼠标左键划选纯文本：松手自动复制到剪贴板（不含边框/`❯` 提示符，软折行不加伪换行）并保留选区高亮，随后可按 `Backspace`/`Delete` 删除选中内容或打字替换（带 undo 快照），`Esc`/单击取消选区；不劫持 `Ctrl+C`。
- 状态栏第一行模型名可直接点击，在模型名正上方弹出**带搜索框**的模型选择列表（与 `alt+i` 共用 `model-selection.ts` 的模型来源与去重，合并会话限定模型与可用模型，支持按 id/provider 多关键词实时过滤）：滚轮/`↑↓` 移动高亮，`Enter` 或单击即切换模型（无凭据失败在底行提示不关窗）；再点一次模型名、点 `[关闭]` 或按 `Esc` 关闭。状态栏思考等级文字同样可点击，在其正上方弹出当前模型支持的思考档位列表：滚轮移高亮、单击即切思考等级并关闭（两个弹窗底行默认提示改为 `点击切换`）。入口与提交在正在生成或模型切换在途时提示并拒绝（同入口仍可关闭）；模型、思考等级与文件三类选择弹窗互斥，同一时刻只保留一个，避免同时打开互相干扰；弹窗支持点击弹窗外部区域自动关闭（只读输入观察，关闭即摘除监听器零残留）。
- 新增分层级文件选择弹窗：点击信息条行首 Nerd Font 曲别针图标或按 `Alt+O` 打开（不设斜杠命令，再点一次切换关闭）；列表首行固定 `..(返回上一层)`（点击返回上一层，取代底栏上一级按钮），单击目录或文件只选中，双击目录打开进入、双击文件、按 `Enter` 或点右下 `插入所选(ENTER)` 插入路径并关闭（目录选中时点它 插入以 `/` 结尾的目录路径），顶部过滤输入框可打字实时筛选当前目录，路径行改为可点击的 `当前[位置]：路径`（点其中 `[位置]` 打开只列盘符不含主目录的列表，单击盘符跨盘切换，再点 `[位置]` 返回；底栏不放盘符按钮，底部改为左 `关闭(ESC)`、右 `插入所选(ENTER)` 两端对齐并删去固定操作提示语），全鼠标按钮与滚轮可用（滚轮像模型列表一样直接移动高亮选中文件/目录，视口跟随滚动，底栏显示可见范围/总数计数）；懒加载只在打开时异步读当前一层目录，关闭时 `dispose()` 清理视图并作废在途读取结果。
- 三类选择弹窗共用挂载与清理逻辑，修复终端按下/松开分包时再点入口会重开的情况；兼容增强键盘协议并跳过粘贴中的伪鼠标序列。文件选择支持 Windows 跨 UNC 共享、macOS 分解形式文件名匹配和 POSIX 控制字符防护，目录排序复用比较器，过滤结果只缓存当前一层。

### 选择弹窗、状态栏与编辑器安全

- 新增业务模块 `session-name.ts`（状态栏与 `alt+i` 改名共用）、`model-selection.ts`（模型来源与去重、`pi.setModel` 唯一 runner、切换锁与生成期间限制）、`picker-layout.ts` / `picker-list.ts`（均不计入共享层，共享层仍 19 个）：统一模型、思考、文件三类选择弹窗的动态布局、列表/滚轮/键盘、几何命中、缓存与紧凑降级；模型/思考用 `row: "100%"` + 打开时锚定的底边留白与动态列夹取，文件居中动态宽高；极窄/极矮至少保留一行、隐藏控件不命中，调整终端尺寸无需关闭重开；文件弹窗双击 `..` 只返回一层。
- `model-selection.ts` 收敛同会话切模型锁：`modelChangeBlock` 在 `pi.setModel` 在途时只挡模型/思考入口并提示「模型切换中，请稍后重试」，正在生成时提示「正在生成，等这一轮结束再切换」；文件选择不受影响；`runModelChange` 统一入口/提交与迟到/reset 释放语义。
- 状态栏模型名/思考文字与会话名的点击热区只覆盖截断后的可见前缀；信息条曲别针热区按实际渲染前缀计算，窄屏放不下时安全隐藏。
- 编辑器选区编辑补齐安全事务：外部 `setText()` 清空旧选区；仅 Pi `pastes` 中真实登记的长粘贴占位符按原子片段处理（手写同形标记保持字面，点击吸附边界、复制/替换展开原文，空粘贴不替换选区）；删除/替换/括号粘贴合并为单步原生 undo 且不发删除中间态。

- `openOverlay` 浮层（`alt+h` 历史问答、`/context`、`alt+r`、`alt+c`）与「查看结果」结果弹窗统一内建弹窗内鼠标划选、松手自动复制局部内容（不设开关）：用 Pi 公开的 `capture` 鼠标捕获接管拖动与松开，在弹窗内画选区高亮并直接从弹窗正文行按列切片复制，不再把方框两侧或上下的底层消息带进剪贴板；支持拖到边缘自动滚动，复制结果用 Pi 公开 `copyToClipboard` 写入，底栏显示结果反馈。
- 结果弹窗打开时经 `ui.onTerminalInput` 模态拦截框外左键与滚轮，放行框内拖拽、鼠标残片与 `Ctrl+C`；`isResultOverlayActive()` 让下层输入框、信息条曲别针与状态栏入口只认领不动作，关闭/失败/`dispose()` 幂等释放监听与守卫。
- 只读浮窗、结果弹窗与选择弹窗统一随终端实时缩放：宽高/位置由 getter 重算并夹在可用区域，极窄/极矮不越界、不输出超宽行；`openOverlay` 仅在挂载时读一帧屏幕定位，缩放不重复读屏、无需关闭重开。
- 子代理面板：任务改为暗黄（`PALETTE_WARN` 压暗一档，与当前操作亮黄箭头区分），默认只显示头部 2 行并附隐藏行提示，不再让长 prompt 刷屏；标题左端与工具 / 思考块同列缩进；无 task 时正文 / 候选 / 结论首个内容行带 `⎿`，有 task 时任务行占用首行连接符；进度目标中的路径缩短 home 且窄宽保末尾文件名，底行在窄屏优先保住 token 与命中率。终态标题新增「查看结果」入口（窄宽 `↗`），点入口只开只读弹窗，点其它位置就地展开/收起完整任务与结论（与 Search/Fetch 一致）。
- 本机开发文档改为推荐在 `settings.json` 的 `extensions` 里直接指向仓库的 `extensions/ui-style.ts`（改代码后 `/reload` 即加载最新源码，无需复制到用户扩展目录），强调与 `pi install` 或复制部署目录三选一，避免双实例同时加载；同步脚本保留为可选复制模式。
- 只支持最新版 Pi（当前基线 **1.12.0**，`pnpm view` 确认；不再维护旧版本）；`pi-host.ts` 集中私有运行时接缝与能力分级（`required` / `enhanced` / `optional`），按 feature 决定安装、降级或阻塞，`alt+c` 展示能力接缝与安装计划（`✔` 可用 / `~` 降级 / `✘` 阻塞 / `—` 关闭）。

### 消息区与统一内容窗口

- 工具、web、思考、摘要、技能横幅与子代理正文统一复用 `content-window.ts`：运行中取尾 4 个 visual rows（运行尾窗用 `contentWindowTailRows` 只从尾部按需取行，不为前面无用源行做样式与折行）；完成态有隐藏内容时顶部提示 + 3 个尾部 visual rows，无隐藏最多 4 行；展开显示全文；提示行不占正文额度，运行中不打提示。
- 普通工具块生命周期收拢到 `createToolPanel`：运行窗口从 `renderCall` 阶段挂载，partial 原位更新同一窗口，完成后结果区接管；`write` 运行中展开显示完整已知内容，`ls` 展开保留圆角框与路径，web 展开保留段间空行。
- 折叠提示统一为 `… 还有 N 行（{键位} 展开）`，键位跟随用户 keybindings；`!` 命令框折叠 20 行，`!!` 用唯一灰。
- 思考块折叠与展开保留同一标题，正文用唯一灰且不叠加斜体（移除 `ITALIC_ON` / `ITALIC_OFF` / `MUTED_ITALIC`），`⎿` 列与工具块对齐；折叠预览按 150ms slot 缓存快照（同 slot 累积、跨 slot 刷新、结束立即对齐），快照只保留尾部最近两段，正文缓存键不含标题扫光帧。
- 技能横幅标题为 `图标 技能名 · N tok`，折叠优先显示 frontmatter 描述（最多 3 个 visual rows），展开显示全文；压缩 / 分支摘要为 4 行窗口，压缩标题带可信 before/after token 与减少百分比。
- 工具标题统一为 `图标 工具名 · ⏱ 耗时 · N 行`，target 不进标题而进入 `⎿` 内容首部，窄宽按 `N 行 → 耗时 → 截短目标 → 去掉目标` 降级；成功 `✔`、失败 `✘`（错误正文红），跳过 `↷`、取消 `⊗`。
- 旧色常量全部删除，统一 `PALETTE_*` 与装饰 / 图表色；用户金保留深 / 浅双值，压缩色为独立 `PALETTE_COMPACTION`（`#6E4D7E`，RGB 110,77,126）。

### 结构化工具与单子代理

- `web_search` / `web_fetch` 消费已部署 web-access 的 v1 展示数据，共用 `status-display.ts` 与工具块生命周期：Search 为查询词加逐引擎状态行，Fetch 为按请求顺序的逐 URL 状态行。
- Search / Fetch 运行与等待子项用注册工具蓝的螺旋彗星（两列槽位与 `✔`/`✘` 对齐），完成 `✔`、失败 `✘`，Search 跳过 `↷`、Search / Fetch 取消 `⊗` 用黄色；标题显示结束状态、交付统计与结果入口，点击在共享只读弹窗查看最终交付结果（Fetch 只展示实际交付正文），旧数据、普通模式或弹窗不可用时退回可展开文本。
- `Codemode` 消费 Pi 推送的 `details.calls` 显示子调用状态行：运行用螺旋彗星（警告色，两列槽位对齐），成功 `✔`、失败 `✘`、取消 `⊗`（唯一灰）；原位更新并保持首次出现顺序，折叠沿用统一尾窗，展开列出全部已知子调用，完成后最终结果接管；顶层无 partial 时显示螺旋彗星加「执行中」。
- 单子代理面板适配新版单代理接口，删除并行 / 链式布局与旧 `results[]` / `messages` 解析：运行中显示排队 / 阶段 / 当前与最近文件操作，以及模型、思考档和实时 usage。
- 子代理排队标题右侧标记（暗注册蓝）、排队进度行标记（注册蓝）与运行标题状态标记（随标题整行扫光）统一用两列螺旋彗星，运行进度行用 `↺ ↻ ⟳ ⟲`（每帧 200ms）；终态显示结论或失败原因、候选提交（折叠短 SHA，展开完整）、worktree、模型 / 思考档与 usage 汇总，点击打开只读结论弹窗；旧版或损坏 details 退回文本。

### 数据面板

- `alt+i` 会话信息面板保留可改项（会话名 / 模型 / 思考强度，支持鼠标、增强键盘协议 CSI-u、括号粘贴与内联下拉；会话名与状态栏共用 `session-name.ts`，模型清单/切换锁共用 `model-selection.ts`，生成中/切换在途拒绝）与创建 / 累计用时 / 轮次 / 条目 / Git 分支 / 目录 / Token / 缓存 / 费用及按 usage kind 的来源拆分；上下文构成与资源清单分别移到 `/context` 与 `alt+r`。
- `/context` 改为最近发送前 provider 请求快照估算：七类互斥（提示词 / 工具 / 技能 / 文件 / 对话消息 / 工具结果 / 其他）+ 可选 `upstream` 单列；按 Magpie 字符口径粗估，收到实报输入后按比例校准并把四舍五入差额补给最大分类，异常高出（至少 2 倍且多出 1024 token）单列 `upstream`，不参与七类排序 / 网格 / 颜色；工具声明按快照实际出现次数归类，同名归并。
- `/context` 明细标题注明「≈ 为粗估」，未核实的分类标「未核实」，无快照或无法解析标「未核实」；保留 16×9 网格、右侧汇总、压缩预留 / 剩余和三列明细，估算值带 `≈`；页头区分 Pi 估算已用与最近实报输入。内宽默认/上限 90 并随终端可用宽度收缩（不再硬保 60），窄屏上下堆叠、网格缩列距仍完整 16×9、汇总优先保住数字、明细三列降为两列/一列，缩放重排同一快照不重新请求上下文。
- `alt+r` 资源面板重做为工具 / 技能 / 扩展 / MCP 四区，按实际三列内容取 60–88 列内宽，窄屏自动降列：工具按当前分支有结果记录的调用计数（含可核实的 Codemode 子调用），MCP 按可核实来源的服务单列。
- `alt+r` 技能列出当前启用与分支已载的并集，已载标绿；扩展只列运行时核实项目并标「完整名单未知」。
- 状态栏技能改为 `Skill(已载/启用)` 两组互斥计数：已载 = 正文注入当前分支，启用 = 当前系统提示列出但未载；共用 `alt+r` 证据，不扫描磁盘、不报总数；启用未知写 `-`，两项都为零时隐藏；第二行右侧左对齐到 `Ctx` 起始列。
- 思考档位直接使用 `@earendil-works/pi-ai/models` 公开的 `getSupportedThinkingLevels`，不维护规则副本；undefined / 非推理模型只有 `off`。
- 上下文色条最低保留 25 格，左侧变长时右侧动态扩展，极窄终端按文案安全降级。
- 浮窗定位统一到 `overlay.ts`：在「终端顶部 ~ 输入框上边框」区域居中再上移 2 行，底部提示水平居中；`/context`、`alt+r`、`alt+c`、`alt+h` 共用同一套浮层基建。

### 历史问答、信息条与启动页

- `alt+h` / `/history` 把当前分支排成「问题 + 回复正文」：每轮用胭脂红分区线显示轮次 / 时间 / 耗时 / token / 过程统计，思考与工具只报次数；压缩摘要单独成条并保持 5 行折叠；任何 user 之前的孤立 assistant 保留为「未配对的助手消息」（虚线分隔，保留正文/时间/用量，不占轮号/锚点，不计入轮数也不占最近 60 轮上限名额）。
- 轮数超 60 先渲染最近 60 轮，`a` 在全部 / 最近 60 轮之间切换并停在原轮次；同一宽度复用最近一次排版与轮次位置，关闭即释放。
- 历史问答视图的相对文件链接按会话工作目录解析，Windows 跟随 Pi 识别 Git Bash / WSL / Cygwin 盘符写法，遵循 `markdown.showLinkUrls` 并在终端支持 OSC 8 时打开文件；Web 工具结果不受影响。
- 输入框上方信息条复用下方状态栏分隔符 `•`（左右各一空格、`muted`）；输出统计按字符类别估算（ASCII 0.25 / 其它 0.5 / 中日韩 1）、按模型校准并纳入近期样本，流式实报稀疏时不倒退，消息末以实报落账。
- 实时 `~tok/s` 用最近约 3 秒有效输出平滑采样，停流 2 秒或工具等待时置空并冻结微波，任务结束显示整轮可测消息的有效流式均速。
- 速度图标为四列微波（八帧，按实时 `tok/s` 在 20 / 60 / 100 / 150 / 220 锚点间连续变速，变速续相位、停流定格，颜色仍橙 / 绿 / 红三档）；耗时图标为双列翻转沙漏：每帧六沙点、中左单点收口，26 段共 3.55 秒（从上往下落沙段 17 段约 118ms，消除短帧漏播与 300ms 级长停），2.010 秒最后一粒进入下半部切琥珀黄，3.302 秒全部回到上半部切回暖橙；空闲回到暖橙色上半部堆沙帧 `⠙⠋`（两列宽），数字不上色。
- 输入框工作中、摘要生成中、三种压缩状态与自动重试共用亮黄 ↔ 暗紫呼吸文案，重试保留次数与倒计时；用户消息 render 兜底剥离背景 SGR，主题调色板由独立 `FEATURES.themePalette` 注入与还原；主题 token 表只以 `WeakRef` 记账（无定时器/`FinalizationRegistry`），丢弃的旧主题 Map 可回收，存活 Map 在 `session_shutdown` 还原，刷新判重看 token 表而不是稳定的 `ui.theme` 代理。
- 启动页扩展清单按 Pi 配置发现手动放置、显式路径和 `pi install` 安装的包入口：只读解析包入口，不重新安装或加载包，遵从资源过滤与项目 trust；显式文件与包入口按文件名显示，加装包不改已有扩展名；无法只读解析时保留本地扩展扫描，并在 `alt+c` 报告降级。
- `edit` 执行中 diff 预览按 Pi 当前路径规则解析字面路径（`~`、`file://`、Windows Git Bash / WSL / Cygwin 盘符写法，原名优先），再按 Pi 的顺序尝试受支持的替代拼法（NFD / 空格 / 引号 / `file://` 段变体）；目录或断链不转去编辑另一份文件，并复用精确 / fuzzy 匹配、唯一命中与重叠检查；实际编辑与完成态 diff 仍以 Pi 返回为准。
- `/` 命令菜单内置命令描述换中文（只换描述，命令名 / 参数提示 / 执行后界面不变）。
- 部署布局改为单目录 `<agent>/extensions/deemo-style/index.ts` + `ui-style.modules/`，同步脚本清理旧平铺部署并写标记文件；`scripts/lib/pi-package.sh` 统一查找 pi 包目录，`tests/run.sh` 与 `scripts/smoke.sh` 共用。
- `tests/run.sh` 默认把 `tsc` 类型错误当阻塞（`UI_STYLE_TSC_FATAL=0` 可放宽）；`UI_STYLE_TSC_STRICT=1` 要求 `tsc` 与 `@types/node` 都存在并额外开 `--strict`，缺任一或类型错误直接失败；测试必须实际执行（未看到测试计数也失败）。
- 新增 `theme-palette.ts`、`resource-patterns.ts`（匹配与有界 LRU）、`panel-chrome.ts`、`git-status-poller.ts`、`context-capture.ts` / `context-snapshot.ts` / `context-contract.ts`、`resources-evidence.ts` 等模块；删除旧 `context-breakdown` 投影估算，`/context` 分类颜色统一来自 `theme.ts` 的 `CONTEXT_CHART_COLORS`；文档与契约按最终实现对齐。

## [1.4.0] - 2026-12-12` ↔ tag `v1.4.0`）；原指令会让人写出 38 条历史里唯一一条带 `v` 的标题。
  补上 `v1.0.0` / `v1.0.1` 同样没有补 tag（tag 实际从 `v1.0.2` 起）。
- `README` 目录结构补齐根目录漏列的部分：`docs/adr/`、`docs/agents/`、`.scratch/`、`GLOSSARY.md`、
  `CHANGELOG.md`。

### 工单：元数据统一为裸行式字段

- `.scratch/architecture-deepening/issues/` 下 10 个工单：`**Status:** done` → `Status: done`，
  并按 `docs/agents/triage-labels.md` 的 Encoding 补一行 `Category: enhancement`
  （10 票都是结构重构 / 接口收窄，没有 `bug`）。
- `docs/agents/issue-tracker.md`：完成票的指令 `set **Status:** done` → `set Status: done`，
  与同目录的 `triage-labels.md`、以及 `Type:` / `Claim` / `Resolve` 等字段的写法保持一致。

### 修复：`scripts/smoke.sh` 在 pnpm 全局安装的机器上必崩

- 新增 `scripts/lib/pi-package.sh`，把「找 pi 包目录 / 找依赖目录」收成一处（`find_pi_package` /
  `find_pi_deps_dir` / `shim_node_paths`），`tests/run.sh` 与 `scripts/smoke.sh` 共同 `source` 它。
- 背景：本机 pi 是 **pnpm 全局**安装（`~/.local/share/pnpm/bin/pi` 是普通 shim 文件，`readlink -f`
  解不出真身，`npm root -g` 指向的 linuxbrew 下没有 pi）。旧版 `smoke.sh` 只认 Homebrew / npm 全局
  两种布局，`PI_PKG` 为空，第 3 步拼出 `file:///dist/index.js` → `ERR_MODULE_NOT_FOUND`。
  `tests/run.sh` 早在 `33cb729` 就修过这类 shim 布局，但 `smoke.sh` 没拿到同一套逻辑——同类修复只落了一半。
- 现在 `bash scripts/smoke.sh` 全链路通过：214 用例 → 干净 agent 目录安装 → 真实包发现 → 加载 `ui-style.ts`。
- `tests/run.sh` 行为不变（同样的 `PI_PACKAGE_DIR` / `PI_DEPS_DIR` 环境变量与报错文案）。

## [1.4.0] - 2026-12-12

### 清理：删掉过时的待做清单，修正文档里的过时内容

- 删除 `docs/TODO-overlays.md`：那是早期不成熟的 overlay 候选清单（25 个点子 + 旧版 pi 源码核对），
  overlay 基建与 #24 自检落地后，剩下的条目改由 `.scratch/` 工单流程管理。
- `README`：`-e` 的包来源限制去掉版本绑定断言；功能表补上「兼容性自检」；
  键位表补上兼容性自检快捷键；已知限制补全打补丁的对象并指向自检面板；发布段改为 `v<版本>` 占位，
  并注明「CHANGELOG 顶部版本号要与最新 tag 对齐」（当前 tag 停在 v1.2.0，落后于 1.3.x）。
- `GLOSSARY.md`：删掉没人用的「切宽」，「画面开关」改为代码与文档都在用的「功能开关」。
- 测试里的个人绝对路径（`/home/sunqiulei/...`）改成中性路径；其中一条依赖「路径在 home 下」的
  用例改成用 `homedir()` 现算，避免换机器就失效。

### 新增：overlay 基建 + 兼容性自检（`alt+c`）

- **`overlay.ts`（overlay 面板基建）**：把「居中浮层的外框 + 滚动窗口 + 导航键 + 鼠标滚轮 + 宽度变化重排」抽成一处。外框复用 `framePanel`、视口与夹取复用 `panelViewport`/`clampScroll`；导航键做成纯函数 `overlayNavAction`（`↑↓/jk`、`PgUp/PgDn`、`Home/End`、`g/G`、`Esc/q`）。调用方只给「标题 + 行 + 可选 `rebuild(innerWidth)` + 可选 `onKey`」。
- **`compat-check.ts`（`alt+c`）**：逐个探测扩展依赖的 pi 内部零件、能力接缝与 feature 安装计划。分组打印 `✔/~/✘/—` 状态，升级 pi 后按一次键就知道哪块增强会退回原生行为。
- 说明一条边界：实例字段（`contentContainer` / `childLines.parts` / `hideThinkingBlock` / `outputPad`）在构造函数里赋值，**静态探不到**；要做只能构造真实实例并跑一次渲染，对这个"看一眼"的工具不划算，所以只覆盖静态可判的部分。
- 新增 3 条测试：导航键映射（真实转义序列）、分组排版与汇总 + **当前 pi 上静态探测必须全绿**（升级时的回归护栏）、以及一条端到端行为测试（通过 `ctx.ui.custom` 打开 → 渲染出勾选行 → 滚动 → `Esc` 关闭）。
- 214 用例全绿、51 模块、static-check 与 `tsc`（默认 / `--strict`）通过。

### 工程：补上「失败重试」用例 + 共享层计数纳入检查

- **启动缓存的失败重试**：真实扫描对 fs 错误全容忍；`getStartupData(cwd, { force, scan })` 接受可注入的 `scan`（默认 `collectStartupData`），并覆盖首次扫描失败不写缓存、下一次重新扫描、成功后回填。
- **共享层计数**：`modules/README.md` 里「共享层是 13 个平级模块」以前靠人工同步。`static-check` 新增一条：该段里列出的**实际存在的**模块数必须等于声明的数字。做过故障注入验证（把 13 改成 14 → 报错；改回 → 通过）。
- 211 用例全绿、49 模块、static-check 六条检查、`tsc`（默认 / `--strict`）通过。

### 深化：信息条的速度估算提成纯状态机（tps-estimator.ts）

- 这套规则以前全在 `setupInfoBar()` 的事件闭包里（`calibrate`、`max(real, est × ratio)`、首字延迟「只记第一份」、0.2s/0.5s 两道门槛），**零直接测试**——只有把估算器写成纯状态机，才能不等真实 provider 就验证。
- 新增 `tps-estimator.ts`：`createTpsState` / `startTurn` / `startMessage` / `addDelta` / `endMessage` / `currentSpeed` / `liveOutputTokens` / `resetTps` / `estimateContentChars`。状态是普通对象（渲染侧直接读字段），**规则只在方法里**。
- 信息条的事件处理缩成「转调」：`message_start` → `startMessage`，`message_update` → `addDelta`，`message_end` → `endMessage`（落账值由它返回），`agent_start` → `startTurn`，`session_shutdown` → `resetTps`。`calibrate` 闭包、`realTokens`/`contentChars`/`ttftMs` 三个局部变量、`getTtft` 透传都删掉了。
- 新增 1 条纯用例（6 组、20+ 断言）：估算取大、首字延迟只记第一份、结束时的速度与校准（含样本太小与上下限）、实时速度门槛与回落、会话重置、内容字符量级。
- `infobar.ts` 553 → 500 行。行为零变化：211 用例全绿、49 模块、static-check 与 `tsc` 通过。

### 深化：info-panel 的鼠标命中提成纯函数

- 新增 `info-panel-mouse.ts`：`classifyPanelMouse(event, layout)` 把一次鼠标事件翻译成动作（滚动 / 转发给下拉 / 收起下拉 / 快切 / 展开下拉 / 聚焦 / 改名 / 交还 pi），`dropdownInnerWidth` 单独给出下拉内容宽度。
- 坐标换算全部集中到这一个纯函数里：顶边框 +1、`framePanel` 的 "│ " 两列、下拉自己的内边距 + 边框、箭头区按**可见宽度**算、负坐标钳 0。以前这些只能靠"构造真组件 + 发鼠标事件"间接验证，而它正是「点击展开/链接整体偏几列」这类 bug 的所在。
- `handleMouse` 缩成一个 `switch (action.kind)`：每个分支只做副作用（改滚动、转发给 `SelectList`、开下拉、进改名、重绘）。`handled / handled:false / undefined` 三种语义与原实现逐条对齐。
- 新增 1 条纯用例（8 组、30+ 断言），覆盖滚轮 / 下拉内外 / 箭头方向 / 值点击 / 双击改名 / 普通聚焦 / 非左键 / 边界行。
- `info-panel.ts` 936 → 900 行。行为零变化：210 用例全绿（含原有 5 条鼠标行为测试）、48 模块、static-check 与 `tsc` 通过。

### 深化：info-panel 的下拉逻辑提成纯函数

- 新增 `info-panel-dropdown.ts`：`dropdownItemsFor(view, field)`（模型项说明行 = `provider · 上下文窗口 · ⚡`；思考项 = 当前模型**支持**的档位 + 中文说明）、`filterDropdownItems`（沿用 pi-tui 的 `fuzzyFilter`，无匹配返回**空**而不是全量——否则 Enter 会误切）、`preservedIndex`（过滤后落回同名项，空结果 -1）、`dropdownCapacity`（可见行数随终端缩，最低 3）。
- 面板里 `dropdownItems`（~28 行格式化）与 `applyDropdownFilter` 里的过滤/选中恢复/容量公式改为调用它们；`SelectList` 的接线、按键与重绘仍留在组件里（那是状态机，不是规则）。
- 新增 1 条纯用例（选项/过滤/位置/容量 4 组断言），信息面板的下拉规则首次可以不等 TUI 就能验证。
- `info-panel.ts` 965 → 936 行。行为零变化：209 用例全绿、47 模块、static-check 与 `tsc` 通过。

### 深化：text.ts 拆成 预览 / 块时钟 / 连接符 / 数字格式化

`text.ts` **993 → 287 行**（本轮起点 830），三个杂货铺式职责各归其位：

- `text-preview.ts`（267）：折叠预览（取头 N 行 + 「还有 N 行」）、取尾（字符/字节、按行/按 SGR/代理对对齐）、换行归一、单复数名词、行数统计——纯字符串族。
- `block-clock.ts`（166）：`BlockClock` / `TimerState` / `getTimerState`、`touchClock`（幂等）、`clockElapsedMs` / `clockText` / `execClockText` / `liveClockText`（首帧阈值 + 定格）、`liveTitle` / `blockTitle`。这是「块」的概念，不是文本格式化。
- `connector-text.ts`（165）：`connectorLines`（换行/截断 + 缩进 + 连接符 + hang）、`runningLine`、`formatIndentedPreview`（keyHint 跟用户键位）。
- `text.ts`（287）：数字/时长格式化、token 缩写、上下文占用缓存、工具输出取文本、宽度与 LRU 工具、`setText`。

依赖方向：`block-clock → text`（只取 `formatPanelDuration`）、`connector-text → text-preview`，其余单向；共享层从 10 个平级模块变成 13 个，`text.ts` 不再是整个共享层的落脚点。

行为零变化：208 用例全绿、46 个模块、static-check 与 `tsc`（默认 / `--strict`）通过。

### 深化：assistant 拆出思考块与渲染统计

- `assistant.ts` **1,069 → 643 行**，只剩补丁本体（渲染变换、鼠标换算、布局分析、内容生命周期）与契约形状。
- 拆出两块：
  - `thinking-preview.ts`（375）：思考块的计时记录、折叠态预览（⎿ + 12 行尾窗、实例跨 `updateContent` 复用）、标题（思考中... / 思考），以及把 pi 单行标签换成这套的 `applyThinkingHeaders`；
  - `render-stats.ts`（97）：按消息时间戳记账的渲染行数（有界 200 条、同毫秒按仲裁序号取最新），**读者是 `reading.ts`**——以前它从 1,000 行的补丁模块里被读，属于"跨模块状态住在别人的实现里"。
- 依赖方向：`assistant → {thinking-preview, render-stats}`、`thinking-preview → render-stats`、`reading → render-stats`；`thinking-preview` 只声明自己用到的那几个字段（`ThinkingHost` / `ThinkingMessageLike`），不反向依赖 `assistant` 的运行时类型，因此无环。
- 行为零变化：208 用例全绿、43 个模块、static-check 与 `tsc`（默认 / `--strict`）通过。

### 深化：panels 拆成 配置 / 视图 / 工具集 / web 四块

- `panels.ts` **1,031 → 362 行**，只剩「工具配置 + 注册」：标题规格表、各工具的面板工厂、工具名 → 工厂的查表。
- 拆出三块：
  - `panel-views.ts`（331 行）：视图层——`PanelHeaderView` / `HeaderBodyView` / `LsBoxView` / `previewView` / `lsView`，以及共用契约 `PanelHeaderSpec` / `PanelState` / `ResultView`；
  - `panel-kit.ts`（256 行）：工具集——计时（`usePanelClock`）、收尾定格、标题与结果区的通用装配、partial 尾取；
  - `web-tool-panel.ts`：`web_search` / `web_fetch` 整族（query/URL 与结果共用统一窗口，展开也使用同一内容源）。
- 依赖方向单一：`panels → {kit, views, web}`、`kit → views`、`web → {kit, views}`；`views` 在最下层，只依赖共享层与 pi 类型，没有任何反向依赖。
- 行为零变化：208 用例全绿、41 个模块、static-check 与 `tsc`（默认 / `--strict`）通过。

### 深化：assistant 的鼠标换算提成纯函数

- `assistant.ts` 里把**显示坐标**换算回「未打补丁时」坐标的逻辑，从 `patchedHandleMouse`
  内联的 ~50 行里抽成 `mapMouseToRaw(event, layout)`。这段以前只能靠构造真实组件的行为
  测试间接撞到，而它正是「点击展开/链接整体偏几列」这类 bug 的所在。
- 三条规则显式化：窄屏（宽度 ≤ 内边距 + 2）不换算、无布局时按正文位移近似、有布局时用
  `rawLineOf[y]` 找回原始行并按 `lineShift[y]` 换算水平位移；坐标一律钳到 0。
- 新增 1 条纯用例（6 种输入），覆盖上面三条 + 越界行 + 非法宽度。208 用例全绿。

### 工程：pi 1.10.0 适配核对

- **结论：1.10.0 下不用改代码就能跑**。用 pi 1.10.0 + pi-tui 1.10.0 跑完整套：static-check、`tsc`（默认 / `--strict`）、207 用例全绿。API 面 1.6.1 → 1.10.0 只新增 4 个导出（`PendingNamespace` / `SHELL_COMMAND_ENV_VAR` / `SystemPromptModel` / `UsageRecord`），**没有删除任何导出**；1.10 的 breaking change（codemode `reachesTools`）我们没用到；其 `session_compact_failed` 事件我们早已监听。
- **测试默认跑在哪个 pi 上**（真隐患）：本机 `pi` 是 pnpm 的 shell shim，`tests/run.sh` 原来只认符号链接，认不出它 → 默认直接报「找不到 pi 包」，而历史测试跑的是 `pi-web-access` 里那份 **1.6.1** 副本。现在脚本会解析 shim 里的 `NODE_PATH`，默认就能跑在**本机实际安装的 pi**（1.10.0）上；`PI_PACKAGE_DIR` / `PI_DEPS_DIR` 显式覆盖仍然生效。装出来的包不带 `@types/node` 时，从本机其它项目借一份，类型检查才不会误报。
- README 的版本要求从「1.5.x / 1.6.x」改成「1.6.x – 1.10.x（在 1.10.0 上开发与测试）」。
- 删掉 `assistant.ts` 的 `mouseLayout` 回退分支：pi-tui 1.6.1 与 1.10.0 的产物里都没有这个字段（本项目也不支持 1.6 之前的版本），现在只保留 `childLines.parts` + 兜底逐块渲染两条。
- 展开提示不再硬编码 `Ctrl+O`：改用 `keyText("app.tools.expand")`（键位未初始化时退回 `ctrl+o`），与 pi 1.10 修掉的是同一类问题——用户改键后提示不会再说错。

### 工程：把「文档脱节」变成检查（retro）

- `tests/static-check.mjs` 新增三条文档一致性检查（都是本轮靠人工评审才发现的问题，各出现 4 / 4 / 1 次）：
  1. README 写的用例数 = `tests/*.test.ts` 里 `test(` 的条数；
  2. 根 README 的目录结构清单 = 实际模块文件（漏列 / 多列都报）；
  3. 同一个颜色字面量不许出现在两个以上模块文件（唯一出处 = `theme.ts`）。
- 三条都做过**故障注入验证**：把用例数改成 999、往 `panels.ts` 塞一个重复的 `\x1b[38;2;…m`，检查分别报错；改回后通过。
- 顺手修了当前唯一的漂移：README 写「206 个用例」，实际 207。
- `AGENTS.md` 加一行导航指针（怎么跑检查 + 本机要设 `PI_PACKAGE_DIR` / `PI_DEPS_DIR`）。
- `modules/README.md` 的测试节补两条评审规则：断言写字面值（不要用被验证的函数算期望）、搬动/删除模块后清掉注释里的旧指代。

### 架构深化 10：审计「只被测试引用」的导出

- **53** 个只被测试引用的导出逐个定性：**37** 个是算法/纯函数/组件（没有更高层入口能同样精确地观测）、**10** 个是契约常量（判据是**唯一出处**）、**3** 个参照实现（`computeSessionStats` / `collectUsageByKind` / `messageChars`，生产不调用）、**1** 个测试钩子、**2** 个 patch 生命周期函数。
- 删掉 2 个真死：`formatDateTime`（零调用）、`COMPACTION_TEXT`（06 把压缩文案搬进 `compaction-state.ts` 后成了重复常量，测试改为断言 `compactionLabel(undefined, "running")`）。
- 判据写进 `extensions/ui-style.modules/README.md` 的「测试面」一节：**五种**情况允许，**不成立**的是「有更高层入口却绕过它去测内部步骤」。第一版扫描漏了 4 个「命名空间访问」型用法（`const {{ x }} = module` 形式），评审后补上并重算为 53。
- 没有做「全降私有」的大改：那 34 个降私有只能改成经渲染层间接断言，精确度会掉，而且不构成泄漏。
- 207 用例全绿；`COMPACTION_TEXT` 那条断言改成**字面值**（第一版把期望值取自被验证的函数，等于同义反复），`compactionLabel` 三态的字面断言仍在。static-check 与 `tsc`（默认 / `--strict`）通过。

### 架构深化 04：startup 拆成 扫描 / 缓存 / 渲染（C5）

- `startup.ts` 1,089 行 → **65 行**，只留生命周期接线（session_start 取缓存或触发扫描、喂数据给 header、reload 清缓存）。
- 三件事各归其位：`resource-scan.ts`（发现：settings 规则 / 上下文文件 / 技能树 / 扩展 / mcp.json）、`resource-cache.ts`（真 LRU + in-flight 去重 + 两个对外数据源）、`startup-view.ts`（logo + 清单渲染 + `StartupHeader`）。
- 副产品：「MCP 每次现读」这条策略从"和缓存混在同一个函数里"变成模块文档里的显式约定；缓存那两个 Map 不再对外暴露，改为 `cachedStartupData()` / `clearStartupCache()` —— `setupStartupHeader` 不再直接摸 Map。
- 行为零变化：模块数 35 → 38，207 用例全绿（原 206 + 新增缓存用例 1），static-check 与 `tsc`（默认 / `--strict`）通过。

### 架构深化 05：切模型的待收敛值——判定保持字段

- 结论：`modelOverride` **留在组件私有字段**。它是渲染状态（面板关闭即销毁、跨会话无意义），而跨面板的规则已经全部在纯函数 `reconcileModel` 里；包成状态对象只会多一层没有行为的转发。
- 判断写在 `reconcileModel` 的文档注释里（附「为什么不写 ADR」），组件的字段注释加了指路；`refresh()` 本来就已经只剩两行。
- 这是工单 05 允许的第二条交付路径（「判定保持现状 + 记录理由」）。行为零变化：206 用例全绿，static-check 与 `tsc`（默认 / `--strict`）通过。

### 架构深化 01：收窄共享层导出面

- 16 个「没有任何 import 方」的导出逐个定性：15 个降级为模块私有（`OSC_CSI_SOURCE` / `ANSI_SEQUENCE` / `CONTROL_CHARS` / `ASCII_ONLY` / `outputCache` / `getTextComponent` / `BlockTitleSpec` / `PreviewSource` / `ConnectorLineOptions` / `MESSAGE_ICON_WIDTH` / `BLOCK_INDENT_WIDTH` / `SKY_BLUE_RGB` / `PREVIEW_CONNECTOR_LEAD` / `LiveTailSource` / `LiveTailOptions`），1 个真死（`THINKING_YELLOW`）删掉。
- 共享层导出数 159 → 143，**零 import 方 = 0**；对齐系统的两个「原点」与正则片段从此都是模块私有，想复用就走函数。
- 唯一保留的测试口子 `stripHomePrefix` 就地注明理由（参数已显式化，降级只能靠替身 `process.platform`）。
- **新发现**：另有 51 个导出只被测试引用（公开面只有测试在消费）。数量远超本单预期，另起工单 10 审计，不在本单夹带。
- 206 用例全绿，static-check 与 `tsc`（默认 / `--strict`）通过。

### 架构深化 09：统一节拍口径（C4b）

Grilling 定的模型：**两层，不是一层**。

- **节拍** `ANIMATION_TICK_MS = 100`（唯一旋钮，驱动渲染频率）——数值不动。
- **缓存粒度**只允许两档：`SIGNATURE_TICK_MS`（= 节拍，跟画面同频的内容）与 `SIGNATURE_TICK_FAST_MS`（= 节拍 ÷2，高频重算太贵但必须比画面细的内容）。原先散落的 `CHILD_SIGNATURE_TICK_MS`(50) / `SUMMARY_TICK_MS`(100) / `ASSISTANT_STREAM_FRAME_MS`(50) / `SHIMMER_FRAME_MS`(40) 全部并进这两档。
- **观感参数**（动画长什么样）集中到 `motion.ts`：`SHIMMER_PERIOD_MS`、`THINKING_REFRESH_MS`(150)、`WORKING_INTERVAL_MS`(180)、`BREATH_PERIOD_MS`(3400)、`HOURGLASS_FRAME_MS`(1200)。`THINKING_REFRESH_MS` 是「防抖快照」而不是缓存粒度，**不进两档**。
- **实际观感变化只有一处**：扫光帧号粒度 40ms → 50ms（10fps 下不可见）。其余数值与改动前完全相同——这张票原本以为会改观感，收敛下来是零观感变化，因为模型 B 保住了现有取值。
- 新增两条验收用例：`CachedView` 探针（同节拍命中且复用同一数组 / 跨节拍必重算且换新数组），以及「缓存粒度恒为节拍或它的一半」这条口径断言。
- 206 用例全绿（原 205 + 新增 1），static-check 与 `tsc`（默认 / `--strict`）通过。
- 工单：`.scratch/architecture-deepening/issues/09`（已完成）。至此架构评审的 C1～C9 全部落地。

### 架构深化 03：缓存签名变成真纯函数（C4a）

- 块缓存签名不再自己读墙钟：`now` 成为 `ChildCacheSignatureOptions` 的**必传**字段（类型层面绕不过去），节拍常量当时命名为 `CHILD_SIGNATURE_TICK_MS`（09 之后并入 `SIGNATURE_TICK_FAST_MS`）。
- `CachedView.render()` 一帧只取一次钟：`renderNow` 同时供 `cacheKey(now)` 与 `renderLines()` 使用，新增 `tick(now, tickMs)` 让子类按节拍变号，不再各自写 `Math.floor(Date.now() / N)`。
- 5 个子类改收 `now`（助手思考块 / 工具面板 / 子代理块 / 子代理结果 / 压缩摘要块）；两处手写节拍改为 `this.tick(...)`。
- 新增用例：把 `Date.now` 换成抛异常的桩后调用签名——它若偷读墙钟就直接炸；另钉住「同节拍内不变、跨节拍必换、完成的块与时间无关」。
- 行为零变化：205 用例全绿（原 204 + 新增 1），static-check 与 `tsc`（默认 / `--strict`）通过。
- 工单：`.scratch/architecture-deepening/issues/03`（已勾完，**解锁 09**）。

### 架构深化 08：pi 契约镜像拆成 pi-shapes.ts

- 外部契约的形状与解引用助手从 `text.ts` 搬到新的 `pi-shapes.ts`：上下文占用快照、单条消息 usage、thinking 块、消息最小形状、工具渲染上下文/结果/选项、`KeyHintFn`，以及 `resolveKeyHint`。
- 判据：这些名字随 **pi 升级**而变，而文本格式化不随；分开后「pi 改字段了要动哪里」一眼可见，`tsc` 也会在调用点报错而不是运行时崩。
- `pi-shapes.ts` 只 import pi 包本身，不依赖任何业务模块；消费这些类型的函数仍留在各自模块（`promptTokens` / `cacheHitRateFromTotals` / `contextUsageCached` / `formatIndentedPreview`）。
- 行为零变化：模块数 34 → 35，204 用例全绿，static-check（含循环依赖）与 `tsc`（默认 / `--strict`）通过。
- 工单：`.scratch/architecture-deepening/issues/08`（已勾完；`text.ts` 这条链收工）。

### 架构深化 07：扫光与节拍拆成 motion.ts

- 主题模块里的「标题扫光」（相位/帧号/逐字符 SGR + 自己的量化缓存）与文本模块里的「统一动画节拍」（80→100ms 单例定时器 + 订阅表）合到新的 `motion.ts`——两者都只回答「这一帧该是什么样」，与静态色板、文本格式化的关系是零。
- `theme.ts` 只剩：`FEATURES`、对齐与配色常量、图标、`⎿` 连接符、颜色基元（`sgr` / `fg24` / `mixRgb` / `perCharGradient`）、`contentWidthOf` 与平台探测。文件头那句「配色 / 图标 / 对齐常量、标题扫光」也一并改掉。
- `text.ts` 去掉节拍一节（连带那句 100ms 的旋钮说明），头注释同步；它现在只管格式化、折叠预览、上下文缓存与文本归一。
- 依赖方向：`motion → theme`（取 `Rgb` / `sgr` / `mixRgb` / `perCharGradient` / `FEATURES`），无环；`text → motion` 仅为 `blockTitle` 的扫光标题。
- 行为零变化：模块数 33 → 34，204 用例全绿，static-check 与 `tsc`（默认 / `--strict`）通过。
- 工单：`.scratch/architecture-deepening/issues/07`（已勾完，解锁 08）。

### 架构深化 06：压缩原因离开文本模块

- `CompactionReason`（`manual` / `threshold` / `overflow`）这个会话级可变状态与它的文案整块搬到新的 `compaction-state.ts`：压缩摘要块在事件里写、输入框 Loader 指示器读，两边直连同一处。
- 动机：它以前住在 `text.ts` 的「统一动画节拍」一节**下面**，与节拍器毫无关系——节标题与内容已经对不上，而这正是“桶装工具”的物证。
- `text.ts` 的节拍一节现在只剩节拍本身（`ANIMATION_TICK_MS` + 订阅/退订）。
- 行为零变化：模块数 32 → 33，204 用例全绿，static-check 与 `tsc`（默认 / `--strict`）通过。
- 工单：`.scratch/architecture-deepening/issues/06`（已勾完，解锁 07）。

### 架构深化 02：ANSI / 控制字符层独立成块

- `text.ts` 里的 ANSI 一族（`stripAnsi` / `cleanText` / `hasVisibleText` / `stripBom` + `OSC_CSI_SOURCE` / `ANSI_SEQUENCE` / `LEADING_*` / `CONTROL_CHARS`）整块移入新的 `ansi.ts`（共享层第 7 个平级模块，纯字符串、零依赖）。
- 6 个消费方（助手消息 / 用户消息 / 信息面板视图 / 工具面板 / 子代理弹窗 / 编辑预览）与测试改为直连；`text.ts` 只剩 `resultOutput` 内部一处 `cleanText` 调用。
- **新增一条用例**：`LEADING_CONTROL` 只认行首控制序列（行中间的 SGR 不算前缀）、`LEADING_SPACES` 从前缀之后才开始吃空格 —— 用户消息左移一列就靠这个口径，此前没有测试钉住。
- 行为零变化：模块数 31 → 32，204 用例全绿（原 203 + 新增 1），static-check 与 `tsc`（默认 / `--strict`）通过。
- 工单：`.scratch/architecture-deepening/issues/02`（已勾完，解锁 06）。

### 评审修复：code-review 两轴（Standards / Spec）

- **与 ADR 对齐**：`info-panel.ts` 不再 `export * from "./info-panel-view.ts"`（测试与外部直接 import 视图模块；与 ADR-0002 一致）；`restoreSelectListThemes` 取消导出（无消费者）。ADR-0001 的生命周期段明确：工厂期补丁走 `withPrototypePatch`，主题 token / selectList 这类随实例或外观出现的补丁由各自模块在 `session_shutdown` 回滚。
- **注释与实现对齐**：`prototype-patch.ts` 里「失权后重新接管仍以 pi 原值为 original」改为实际语义（记的是当时表里的值，与原型槽位同规则）。
- **术语/错字**：`GLOSSARY.md` 的「收口」统一为「收敛」（代码与 CHANGELOG 一直用后者）；测试名「重打不叠层」→「接管不叠层」（重打是 `_Avoid_` 词）；`info-panel.ts`「住遵」→「住在」、CHANGELOG「可钒」→「可验」。
- **过时注释**：`infobar` / `editor` / `context-breakdown` / `TODO-overlays` 里仍指向已删除的 `core.ts`；`theme` / `skill-status` / `startup` 里仍说「状态栏第三行」（早已并入第二行）。
- **直通包装**：`statusline.skillStatuses()` 内联为直接调 `buildSkillStatuses`。
- 静态检查、tsc（默认与 `--strict`）、203 用例全绿。

### 架构深化第三轮：删掉共享层 barrel（C2）

- **C2**：`core.ts`（6 行 `export *`、148 个名字、0 行实现）删除，23 个模块与两个测试文件改为直接从共享层 6 个平级文件 import（`theme` / `text` / `content-version` / `tail` / `path-text` / `prototype-patch`）。共改写 365 个 import 名字，**行为零变化**。
  - 为什么：barrel 把「我要哪一层」从 import 语句里抹掉了（`ACCENT_GREEN` 与 `formatTokens` 住同一个裸命名空间）；27/148 个导出没有外部消费者；`export *` 遇到同名是**静默**丢弃。
  - 决策记入 **ADR-0002**；ADR-0001 的相邻问题同步标记为已解决。
  - `tests/static-check.mjs` 的三条护栏（漏 import / 未使用 import / 循环依赖）因此更能覆盖到真实依赖图。
- 模块数 32 → 31（少了 `core.ts`），静态检查与 `tsc` 均通过；203/203 全绿。

### 架构深化第二轮：三态与模型收敛提回接口后面

- **C3（技能三态）**：`buildSkillStatuses(entries, loaded)` 从 `statusline` 的私有方法搬回 `skill-status.ts` 作纯函数。旧拆分只把类型与着色放进模块，真正会错的三态合并（含「扫描清单里没有但已加载」的兑底）留在 579 行的组件里且零测试；现在三条规则与测试同居，组件只剩拼接与截断。
- **C7（模型收敛）**：`reconcileModel(view, override)` 提成 `info-panel-view.ts` 的纯函数（ctx 追上即清 / 未追上即覆盖并换下标 / 清单外只换模型且不就地改写入参）。旧实现在 `refresh()` 的私有分支里，而测试桩的 `ctx.model` 从不滞后，**那个分支在测试里结构上不可达**；现在三条规则各自可验。
- **C7（位置参数）**：`fieldRow` 从 10 个位置参数（调用点混排 `false`/`""`/`0`）改为 `FieldRowOptions`，与同模块的 `BuildOptions` 同风格。
- **测试**：201 → 203（`buildSkillStatuses` 三条规则 / `reconcileModel` 四种分支）；`tsc` 默认与 `--strict` 均 0 错。
- **测试（外部口径）**：`contextBreakdown` 里「pi 对 `!!` 也是 0」这条**外部假设**改为按版本断言 —— pi 1.9 起 `estimateTokens()` 不再看 `excludeFromContext`（`convertToLlm` 仍会把 `!!` 跳过），本仓库自己的口径仍是 0。本机 pi 1.9.x 下它此前一直红，现在 203/203 全绿。

### 架构深化第一轮：补丁槽位接缝 + 预览工具归位

- **C1（补丁接缝）**：新增 `prototype-patch.ts`，把 `patchPrototypeSlots` / `unpatchPrototypeSlots` / `prototypeOriginal` 从配色模块 `theme.ts` 搬出来——补丁机制和配色本来无关，回滚知识也不该分散在 `theme.ts`（机制）与 `lifecycle.ts`（时序）两处。`core.ts` 加 `export *`，6 个补丁模块的 import 路径不用改。
- **C1（两处绕过接缝的隐藏补丁变成可逆）**：
  - 主题 token：新增 `patchMapSlots` / `unpatchMapSlots`（Map 条目槽位，原值记在模块级 WeakMap，**不往 token 表里塞记账键**）。`user-message` 不再只记最后一个 Theme 实例——pi 切外观会新建实例，旧实现只还原最后一个，其余实例在关功能后永久留成黄字；现在按实例记账、逐个还原。
  - `theme.selectList.selectedText`：`editor` 改走同一套槽位（`prototypeOriginal` 取真正的 pi 原函数，反复 /new、/resume 不叠层），并在 `session_shutdown` 还原（旧写法只防叠加、不回滚）。
- **C9（跨域 import）**：`conclusionHead`（结论取头）从 `subagent-data.ts` 搬到 `text.ts`，与 `headLinesOfTexts` 同居；压缩摘要块不再为了一个取头工具依赖子代理域。
- **测试**：195 → 201（新增 selectList 槽位重打不叠层 / `patchMapSlots` 可逆·幂等·失权·双表独立，以及「多 Theme 实例全部还原」的行为测试）；`tsc` 默认与 `--strict` 均 0 错；既有 1 条 `contextBreakdown` 口径失败与本次改动无关。

### 外部评审第六轮：正确性 + 性能 + 复用重构

- **正确性**：`edit-preview` 把 `resolvePreviewPath` 挪进 try、调用链补 `.catch`（畸形 `file://` 不再让未处理拒绝崩进程）；`statusline` 的 `session_shutdown` 调 `footer.dispose()`（释放分支订阅/git 回调）；`user-message` 记录并还原被改写的主题 token；`editor` 给 `selectList.selectedText` 保存原函数、恒定重建（不叠加、可重打）；`LiveTailView.cacheKey` 恢复纯函数并删除 `refreshMs`/`WindowSnapshot` 死节流；`startup` 的 `dataCache` 改真 LRU；`resultOutput` 缓存加“文本总长度”校验（partial 原地追加不冻屏）；`panels`（历史回放计时）/`reading`（依赖 assistantStyle）注释修正。
- **性能**：`textVersion` 版本号改为**构造时算一次**（`SummaryBlockView`/`SubagentResultView`/`AgentBlockView`，不再每帧 O(n) 哈希）；`recordRenderedLines` 只在缓存 miss 时记录；`collectSkillFiles` 加 realpath `visited` 去重。`statusline` render 触发 git（4s TTL）与 `CachedView` 截断经核实为可接受/非每帧成本，保持。
- **复用/重构**：颜色字面量统一到 `theme` 常量；大小写不敏感判断单一出处（`CASE_INSENSITIVE_FS`）；抽出 `lruGet`/`lruSet` 把三处“满则全清”缓存改真 LRU；抽出 `contentWidthOf()` 统一块正文宽度口径；抽出 `WidthKeyCache` 供 `StatusLineFooter`/`ExecBoxView` 复用（`SessionInfoPanel` 的 rebuild 带鼠标命中副作用、形状不同，保留并注释）；`subagent-panel` 去掉双 `export *`（测试改从源模块 import）；`static-check.mjs` 增加**循环依赖检测**（补上 core barrel 让环更难查的缺口）。`三.6`（startup 固定金色小函数）与主题 token 用途不同，合理保留。
- **工程**：`tests/run.sh` 能自动发现本机 `tsc`（PATH / pi 包内 / npx 缓存 / `TSC_BIN`）；默认只打印**摘要**（不阻塞，`UI_STYLE_TSC_FATAL=1` 才阻塞）。同时把**历史类型债从 50 条清到 0**（默认与 `--strict` 均通过）：主因是原型补丁助手约束放宽为 `P extends object`（连带修好一串 `.call on unknown`），并补 `tailLines`/`timestamp`/`liveOutput` 等字段、少量精确 cast。`run.sh` 现在**默认让类型错误阻塞**（有 tsc 时；`UI_STYLE_TSC_FATAL=0` 可放宽），防止类型债再回归。
- 测试：192 → 195（resultOutput 追加失效 / LRU / contentWidthOf）；全绿。

### 外部评审第五轮：R1–R4 + O1–O4（内容版本号/去重/性能）

- **R1–R3（`textVersion` 重建）**：新建 `content-version.ts`，把 `textVersion()` 从 `text.ts` 抽出并重写：
  - 键改为 **`长度:内容哈希`（FNV-1a + djb2 混成 ~64 位）**，**不存全文**——内存不再随文本长度涨（R3）；
  - 查询 O(1)、**不依赖“字符串对象跨帧是同一个”**（R2；计算 hash 是 O(n)，但只有摘要/结论这类非高频位点在用，活的高频路径走 `childActivityVersion`）；
  - **LRU 逐条淘汰**（命中挪队尾、超容量删最旧一条），而不是“超限整表清空”——消掉“同文本在压力下每帧换号 → cacheKey 永不命中 → 每帧重渲染”的悬崖（R1）。
  - `core.ts` 加 `export * from "./content-version.ts"`；`newContentVersion()` 作为 textVersion 与 activity 版本的共用自增源。
- **R4**：`childActivityVersion` 的结构快照纳入 `thinkingLevel`（底行显示“思考强度”，变了要让签名失效）；正文渲染不受影响（`displayItems` 仍只取 text/toolCall）。
- **O1（去重）**：`session-stats.ts` 抽出通用 `createIncremental()`（append-only 前缀续算 + 周期性全量重算 + 末条签名），`createSessionStatsComputer` / `createUsageByKindComputer` 都改成薄包装，消除两份几乎相同的增量骨架。
- **O2（性能）**：`activityEntry` 命中路径改为**流式比对 `cached.parts`（零分配）**，不再每次新建 `activityParts` 数组。
- **O3（架构）**：内容版本号从“纯工具” `text.ts` 移到独立 `content-version.ts`；textVersion 与 activity 版本统一用 `newContentVersion()` 自增。
- **O4（文档）**：`text.ts` / `content-version.ts` / modules README / 根 README 同步说明新分层与“对象身份/哈希成本”取舍。
- 测试：190 → 192（新增 R4 思考档位换号、textVersion LRU 不抖动/大量文本不崩）；全绿 + 静态检查通过。

### 外部评审第四轮：N1–N8 修复 + 补回归测试

- **N3（缓存键不再用采样指纹）** 删掉 `contentFingerprint` / `tailFingerprint`，换成精确的
  `textVersion()`（同一文本恒为同号、任何位置的**等长改写**必换号，双闸门防增长）；
  子代理 activity 另走 `childActivityVersion()`（复用 activity 缓存里的版本号，连哈希都不用算）。
  受影响的三处“必须失效”位：`childCacheSignature`（activity + resultText）、
  `SubagentResultView.cacheKey`、`SummaryBlockView.cacheKey`。
  旧实现的采样指纹在 >72 字符的文本上会漏掉中段等长改写（实测 300 字符只改中间 16 字符时
  `tailFingerprint` 相同），而 B1 刚把 `childActivityText` 改成逐项精确比较——签名层不该再把它
  的精确性丢掉。
- **N2（补回归测试，183 → 190）**
  - `A1 回归`：`patchSummaryStatusIndicators()` 连打 3 次也只包一层（用 `__uiStylePatched`
    读取次数当探针：单层读 1 次，逐层叠加每层多读一次），`unpatch` 后回到 pi 原方法。
    回退 `editor.ts` 的 `prototypeOriginal` 后该用例会变红（已验证）。
  - `A2 回归`：并行运行中的 **pending** 子代理块不能被 `state.blockCache` 冻住（两次渲染共用
    同一个 state、推进一帧，pending 块标题必须变化）。回退 `runningOf` 后该用例会变红（已验证）。
  - `childCacheSignature` 中段等长改写必须失效（N3 回归，回退指纹实现后会变红，已验证）。
  - `textVersion` / `takeTail`（字符/字节 × line/sgr/代理对）/ `countTextLines` /
    `childActivityVersion` / `createUsageByKindComputer`（末条就地改写立即生效）直接单测。
- **N5** `createUsageByKindComputer()` 补上“末条 usage 数值”校验（`usageEntryKey`，O(1)）：
  末条成本 / kind 被就地改写立即生效，不再等 20 次全量重算（与 stats 增量器同口径）。
- **N1** `tests/run.sh` 的可选 `tsc` 步骤：把 `@types/node` 一起链进临时 `node_modules`
  （TS 的 typeRoots 不会穿过 pi 包的符号链接，缺了会报一串 `Cannot find module 'node:fs/promises'`）；
  `--strict` 改为 `UI_STYLE_TSC_STRICT=1` 可选；`UI_STYLE_TSC_FATAL=1` 用显式 `if` 阻塞。
- **N4** 统一“`/reload` 会不会重建组件”的说法：pi 1.8.0 在 `/reload`、`/new`、`/resume`、`/fork`
  都会 `rebuildChatFromMessages()` 重建全部消息组件。`assistant.ts` 里“pi 不会重建已有的消息组件”
  是过期注释，已改成“这些路径会重建，但 `pi -e` 热加载 / 局部重建不保证换实例”，
  缓存 schema 自检保留（便宜的保险）。
- **N6** 删掉 `subagent-panel.ts` 里 `MultiAgentView.renderLines` 的死变量 `blockLines`。
- **N7** 根 README「目录结构」补上 `skill-status.ts` 与 `info-panel-view.ts`。
- **N8** 删掉死导出 `breathIntensity`（`speedFrame` 移除后已无调用者）。
- **C6** `panels.ts` 的 `EditCallView` 改名 `HeaderBodyView`（write / edit / web 三个面板共用）。
- modules README：`text.ts` / `session-stats.ts` 两行补上新原语与两个增量器的校验口径。

### 外部评审第三轮：A1–E 全项核对修复

- **A1** `editor.ts`：Loader 补丁由直读 `proto.updateDisplay` 改为 `prototypeOriginal()`。
  原实现每次 `session_start` 重打都抓到上一次的 patched 闭包，套成逐层叠加的包裹链
  （启动即 2 层、只 start 不 shutdown 会继续增长）；改用 `prototypeOriginal` 后恒为单层。
- **A2** `subagent-panel.ts`：块缓存签名与 build 的 running 口径统一（新增 `runningOf`，
  签名与 `AgentBlockView` 的 running 同源）。修复并行模式下 `pending` 子代理块签名不随
  帧号变化 → 缓存永久命中 → 扫光/耗时冻结。
- **A3** `info-panel.ts`：概览新增「用时（activeMs）/轮次（turnCount）」行，把原本只算
  不显的两项真正用起来；修正 `session-stats.ts` 关于 `sessionAgeMs` 用于“时长”的过期注释。
- **A4** `tests/run.sh` 增加可选的 `tsc --noEmit`（无 tsc 自动跳过；`UI_STYLE_TSC_FATAL=1`
  可让类型错误阻塞）；`infobar.ts` / `statusline.ts` 的参数属性改为显式字段，和项目
  「不用不可擦除语法」的约定一致。
- **A5** `summary-blocks.ts`：去掉 `summaryOriginals` 强引用 Map（改为不追踪实例、
  `/reload` 由 pi 重建 transcript），消除会话内实例被永久持有的泄漏。
- **A6** `infobar.ts`：非 TUI（print/json）模式不再空转 100ms 订阅节拍（加 `tuiMode` 守卫）。
- **B1** `subagent-data.ts`：`childActivityText` 快路径改为轻量结构快照逐项比对，去掉
  每帧 `contentFingerprint` 切片 + 大字符串 join（分配从 O(正文字节) 降到 O(part)），
  同时保留“中间消息等长改写也失效”的语义。
- **B2** `panels.ts`：结果行数改用零分配 `countTextLines()`；web 结果只 split 一次。
- **B3 / D5** `info-panel.ts`：复用 `createSessionStatsComputer()`，并新增增量
  `createUsageByKindComputer()`；增量器额外校验末条时间戳（就地改写立即生效），
  面板每次刷新不再做多趟全量扫描。
- **文档/脚本**：README / pre-commit 用例数订正为 183；modules README 补 `path-text.ts`、
  `info-panel-view.ts`；`sync-to-live.sh` 增加 backups 保留最近 N 份（`UI_STYLE_BACKUPS_KEEP`，默认 20）。

### 去重与重构（C / D）

- 抽出 `blockTitle()`：压缩指示 / 工具面板 / 思考块 / 摘要块 / 子代理块 5 份标题统一。
- 抽出 `takeTail({limit,unit,align})`：`tailSlice` / `cleanedTailText` / `tailByBytes`
  三处“安全取尾”统一（`shortenTail`/`shortenPathLine` 因按宽度/按路径分段语义不同保留）。
- `padRight` 合并进 `fitToWidth`；`panels.ts` 抽出 `settlePanelState()` / `emptyResult()`。
- 命中率公式抽 `cacheHitRateFromTotals()`（session-stats 与 subagent-data 共用）。
- `levels.ts` / `context-bar.ts` 直接从 `theme.ts` import 常量，不再走 `core.ts` barrel。
- 关键失效位（子代理结论 / 摘要块 / 子代理块签名）改用尾部加权 `tailFingerprint()`。
- `info-panel.ts`（1642 行）按职责拆出 `info-panel-view.ts`（数据采集 + 纯渲染 + 类型/常量）；
  组件与交互留存 `info-panel.ts`，旧路径 `export *` 兼容。
- 测试：183 全绿；静态检查通过 30 个模块。

### 状态栏：第三行目录后面显示技能加载三态

- 技能在 pi 里是**渐进式加载**，界面上对应三种状态；状态栏第三行（当前工作目录）
  目录后面现在把它们拼出来（`FEATURES.statuslineSkills` 可关）：
  - **未启用**（灰色）：设置了 `disable-model-invocation`，或被 settings.json
    的 skills 规则排除，连名称+描述都不进系统提示；
  - **启用**（正常色）：名称+描述已写进系统提示（默认态，正文尚未加载）；
  - **完全加载**（绿色）：`/skill:name` 已把完整 SKILL.md 正文注入当前会话
    （从分支消息里的 `<skill name="…">` 块判定）。
  - 只显示技能名，不带任何状态符号；三态靠颜色区分（完全加载绿 / 启用正常色 /
    未启用灰）。
- `skill-status.ts`（新）：三态枚举、按状态着色（只显示名字，无状态符号）、
  `extractLoadedSkillNames()`（从字符串 / 文本块数组两种消息内容里认出已加载技能），
  全部是纯函数、可单测。
- `startup.ts`：新增 `collectSkillEntries(cwd)`，复用启动页按 cwd 的扫描缓存拿到
  「技能名 + 是否启用」，不重复扫描；是否「完全加载」另由 statusline 从会话分支解析
  （只在该分支 leaf 变化时重算，和会话统计同频）。
- `statusline.ts`：技能清单异步加载（与 git 状态同类：缓存 + 飞行中标记 + 完成后
  `revision++` 重绘）；目录优先保住末段项目名，放不下就截断技能条而不是丢目录；
  所有宽度下都不超宽。
- 测试：180 → 182（三态只显示名字 + 逐状态着色；`<skill>` 块解析的字符串/
  块数组/多技能/普通消息不误报）。

### 状态栏：费用与 Total 移到会话信息面板

- `statusline.ts`：状态栏第一行去掉 `Cost ￥x.xx` 与 `Total xxx`（只留 模型 / 思考 /
  缓存命中率）。
- `info-panel.ts`：概览区新增一行「费用 / Total」（`￥` 按美元→人民币固定汇率换算，
  与原来状态栏口径一致）；`USD_TO_CNY` 常量从 statusline 移到 info-panel。
- 测试：`buildSessionInfoRows` 断言概览包含 `费用` / `￥8.88` / `Total`。

### 状态栏：上下文文案 + 色条移到第一行，与左侧元信息等宽对称

- `statusline.ts`：把「Ctx 用量/窗口（百分比）+ ▣ 色条」从第二行移到**第一行右侧**，
  与左侧「模型(供应商) / 思考 / 缓存」同一行；**两侧等宽**——以左侧元信息宽度 W 为
  标准，右侧 Ctx 文案 + 色条也缩到 W 列；左块贴左、右块贴右、中间留空，整体关于
  行中心对称（终端太窄时 W 收到 (innerWidth-1)/2，保证中间至少 1 列）。
- `statusline.ts`：把原来的第三行（目录 + 技能）并入**第二行**，状态栏现在只剩两行：
  第一行元信息 + 上下文色条；第二行 `会话名 • git • 目录 • 技能`。目录过长时从左侧缩，
  技能放在行尾（放不下才截断技能条）。
- 效果（宽 120）：
  `group/deepseek-flash-v4.1(magpie) • high • Cache 96.9%   …   Ctx 176k/1M (16.8%) ▣▣▣…▣`
  （左右两块等宽，中间空出）。
- 测试：色条相关用例改到第一行（`render(w)[0]`）；断言左右两块等宽且行尾是色条。
- `statusline.ts`：整个状态栏右侧再留 1 列空白（`STATUS_RIGHT_PAD`），与左侧的 1 列
  缩进对称——右边缘落在**输入框右边框内侧**（内宽 = width − 左缩进 − 1），与输入框
  内部左右各留一列；最后一列空白由终端 `2K` 清掉。

### 适配 pi 1.8.0 + 三个新接口落地

- **兼容性**：对照 1.8.0 的三条 breaking change（`getShellConfig` / `SessionManager.open`
  的 `sessionDir` / OpenRouter 图片 API 改名），deemo-style 均未用到；在 1.8.0 下
  完整测试 182 → 183 全过。
- `assistant.ts`：思考掩码取子块高度改为读 pi-tui **`Container.childLines.parts`**（1.6+
  的运行时布局缓存，`parts[i].length` 就是高度）；旧的 `mouseLayout` 字段在 1.8.0 已不存在，
  保留为兼容回退、最后才逐块 `render` 量高。这样 streaming 时不再把 thinking 子块
  重复渲染一遍。
- `info-panel.ts`：新增「文件」行，显示会话存档文件（`getSessionFile()`，新会话未落盘时
  退回 `getSessionDir()`），路径按 home 缩并保留末尾段。
- `session-stats.ts` / `info-panel.ts`：新增 `collectUsageByKind()`，把 `type:"usage"` 的
  外部用量（**`pi.appendUsage()`** 的子代理、cache_warm…）按 `kind` 汇总；面板「费用 / Total」
  下面追加「代理 / 预热」等来源行（`￥x.xx · N 次`）。子代理费用本来就会计入总费用
  （branch 里的 usage 条目），这次是把构成拆出来。
- 测试：182 → 183（新增 `collectUsageByKind` 分组/排序/不重复归属；面板断言「文件」与
  费用来源行）。

## [1.3.30] - 2026-11-29

### 会话信息面板：上下文构成

- `context-breakdown.ts`（新）：把 `sessionManager.buildSessionProjection()` 的投影
  按来源拆开——系统提示词 / 工具定义 / 项目上下文 / 技能提示词 / 扩展提示词 /
  用户消息 / 助手回复 / 思考内容 / 工具调用 / 工具结果 / 图片（有 `!` 命令或摘要时
  再多一行「其它」）。
  - 字符口径逐字复刻 pi 的 `estimateTokens()`（chars / 4，图片 4800 字符/张），测试里
    与 `estimateTokens()` **逐条比对**，防止上游改口径后静默漂移；
  - 分项 token 按 `ctx.getContextUsage().tokens` 归一化：百分比之和 = 100%，且与状态栏
    那个 `Ctx` 数字对得上；拿不到总量（刚压缩完）时退回估算和、总量显示 `?`。
- `info-panel.ts`：「概览」与「加载」之间新增「上下文」段：标题行带总量/窗口/百分比
  （百分比沿用状态栏的档位色），分项**按占用大小排序**，每行 `名称 token 占比 条形`；
  条长按最大分项归一化（纯比例会让除两个大项外全是空的，真实占比看百分比列），
  条尾用 1/8 块；**每条按分类色上色**（`CONTEXT_PART_COLORS`：固定饱和度/亮度、
  色相每 30° 一档，提示词类蓝→青→绿→紫→品红、对话类橙/蓝/黄、工具青绿/绿、
  图片粉、其它灰），0 值整行压暗且不画条。投影/用量不可用（旧版 pi、测试桩）时整段
  跳过，不影响其它行。用量走 `contextUsageCached()`，与状态栏 / 信息条共用同一份
  缓存，不额外重建投影。
- `info-panel.ts` / `statusline.ts`：颜色改为**主题 token**（`text` / `muted` /
  `dim` / `accent` / `borderMuted`），不再写死 `128,128,128` / `110,110,110` /
  `125,211,252`。默认的 `system` 主题下这些 token 来自终端自己的调色板，所以面板
  与状态栏会跟着终端配色走；上下文占比条仍用 `CONTEXT_PART_COLORS` 分类色。
  主题切换时 pi 会 `ui.invalidate()`，状态栏缓存（`invalidate()`）跟着失效，不会
  留旧颜色。
- **状态栏配色改为"只表达危险距离"（A 方案）**：
  - 上下文占用（百分比 + 色条）：**<70 青 / <90 黄 / ≥90 红**（`CONTEXT_WARN_AT` /
    `CONTEXT_BAD_AT`）；色条**整条一个颜色**，不再逐格按中点渐变（原来一条里会同时
    出现青/黄/红三种颜色，颜色退化成纹理）。阈值抬到 70/90 是因为 200k 窗口下
    80%+ 是常态，太低会让红长期常驻、警报贬值；
  - 缓存命中率：**只在 ≥90% 用青色高亮**（`hitRateAccent()` / `HIT_RATE_GOOD_AT`），
    其余一律中性、永不用红黄——它是不可当场操作的性能指标，报警只会制造焦虑；
    删掉 `hitRateLevel()` / `hitRateMuted()` 的三档逻辑；
  - 速度图标：3 档字形**各配一色**（≤60 青 / 61~150 黄 / ≥151 红）——速度表的
    "热"隐喻：这里的红表示"很快"，与状态栏"上下文快满"的红不在同一语境；
  - 调色板：`LEVEL_ORANGE`（橙 `248,107,29`）换成 `LEVEL_YELLOW`（= `WARN_YELLOW`
    `227,179,65`）。橙与红的色相只差 13°、亮度差 0.2%，小字号/单格色条上分不开，
    而且橙红正是红绿色觉缺陷的混淆轴；换成黄后色相拉开到 ~36°。
- `infobar.ts`：信息条的**沙漏（耗时）图标取消上色**（去掉 `HOURGLASS_COLOR`），
  跟整行一样用默认前景色；后面那个空格也不再染色。
- `infobar.ts`：信息条的速度图标（`xx.x tok/s`）去掉**亮度呼吸动画**，只保留
  三档配色（≤60 天青 / 61~150 黄 / ≥151 红）；`speedFrame()` / `speedIdleFrame()`
  换成纯函数 `speedIcon(speed)`，不再接受时间参数，同一速度的颜色永远固定。
- `levels.ts` / `info-panel.ts` / `statusline.ts` / `editor.ts`：**档位文字统一不上色**
  （删掉 `THINKING_COLORS` / `thinkingText()` / `thinkingLevelRgb()` / `LEVEL_MODE`），
  状态栏与信息面板的档位都走各自的 `text` 色。唯一的档位配色是**输入框圆角边框**，
  用状态栏那套统一三色做四档映射（`thinkingBorderRgb()`）：
  **off → 终端默认边框色**（不上色）、minimal·low → 青 `rgb(99,187,208)`、
  medium·high → 黄 `rgb(227,179,65)`、xhigh·max → 红 `rgb(240,63,36)`；
  `!` bash 模式优先用 `bashMode`。`RoundedEditor` 重新接管 `borderColor`
  （getter 按档位算、setter 吃掉 pi 写入的 7 档 ramp），每帧读一次档位并按档缓存闭包，
  面板里改档位后下一帧边框就变。
- 测试：167 → 177（拆分口径与分类、归一化与退化、`其它` 按需出现、排序/条形、
  分类色唯一且两两 RGB 距离 ≥ 30、面板颜色全部走主题 token（无硬编码灰）、面板行宽
  与「无 context 时整段不渲染」、档位文字不上色（真实渲染）、输入框边框四档映射
  （含 bashMode 与「忽略 pi 写入的 ramp」）、命中率只在 ≥90% 上色、上下文 <70/<90/≥90 三档。


### 子代理审计（hy4）+ 核对后的修复

- `assistant.ts`：思考块运行中追加 `▍` 前先把最后一行截到 `width-1`（原先整行变
  `width+1`，`CachedView` 会把光标连同正文末字一起换成 `…`）；回归测试扫宽度 20~60。
- `context-breakdown.ts`：`!!`（`excludeFromContext`）不再计入上下文（pi 的
  `estimateTokens()` 对它返回 0，否则「其它」虚高、归一化基准偏移）；本地
  `ContextUsageLike` 删除，复用 core 的定义。
- `info-panel.ts`：`panelInnerWidth()` 允许**窄于** `MIN_INNER`（终端 <58 列时面板
  不再比终端宽：全屏会被裁掉右边，普通模式 pi-tui 直接抛 "exceeds terminal width"）。
- `info-panel.ts`：按 `r` 重扫资源后只换 `view.resources`，不再重复
  `buildSessionProjection()`（原先一次 `r` 投影两次）。
- `startup.ts`：极窄终端（`width < MIN_BOX_WIDTH`）的启动页第一行也截断（宽度 <11
  时原先会输出超宽行）。
- `statusline.ts`：git 请求加自增序号，旧 cwd 的迟到回调不再误清新请求的
  `gitStatusPending`（切目录时不再重复 fork 一次 git）。
- `context-bar.ts`：色条整条同色后改用**一段** SGR 包住所有实心格（原先逐格发
  `sgr`/复位，每帧多 2×格数 个转义序列）。
- `panels.ts`：web 结果窗口在运行中改为**从尾往前**累积（原先每帧 wrap 全部源行
  再截尾，长输出时白烧 CPU）。
- `user-message.ts`：`transformUserMarkdown` 与 `rewriteDeepHeadings` 共用
  `mapOutsideFences()`（原先各写一份 fence 循环）。
- `theme.ts`：修掉引用已删除 `LEVEL_MODE` 的过期注释。
- 测试：178 → 180（思考块满宽光标、`!!` 不计入、窄终端面板宽度、按 `r` 只投影一次、
  启动页极窄宽度、web 长输出尾窗）。

## [1.3.29] - 2026-11-29

### 按外部评审核对结果修完剩余项

- `user-message.ts`：用户消息的 h3~h6 也改写成 `▸`（此前只有助手消息生效，
  与 README / CHANGELOG / 文件头承诺不一致）；fence 状态机按 CommonMark
  区分 ` ``` ` / `~~~` 与最小长度，代码块里的标题不会再被加粗或改写。
- `subagent-*.ts`：缓存签名加入轻量内容指纹（长度 + 首/中/尾片段），
  中间消息被原地等长改写时不再显示旧内容；`renderCachedBlocks` 与
  `AgentBlockView.cacheKey` 统一走 `childCacheSignature()`。
- `statusline.ts`：footer `dispose()` 后置 `disposed` 标志，异步 `git status`
  回调不再写缓存或请求重绘。
- `info-panel.ts`：`isIdle()` 加 typeof + try/catch 守卫（与 editor 一致），
  旧版 pi / 测试桩不再从按键处理抛错。
- `startup.ts`：`withFsSlot` 唤醒后 `while` 复检名额，修复释放/唤醒窗口里
  新调用抢入导致瞬时超过 `MAX_CONCURRENT_FS` 的竞态。
- 公共层：新增 `connectorLines()`（子代理 / 摘要 / 面板参数行）、
  `perCharGradient()` + `cosWave()` / `breathIntensity()`、
  `contentFingerprint()`、`truncateBold()`；`resetContextUsageCache()` 由
  `extension.ts` 的 shutdown 直接调用（删掉只清这一项的 `resetSharedCaches()`，
  名字不再暗示“统一清所有缓存”）。
- 原型补丁生命周期：`withPrototypePatch()` 移到 `lifecycle.ts`，editor 的
  Loader 补丁也改用它。
- 命名：`childFinalOutput` → `childFirstTextOutput`，`childResultText` →
  `childLastTextOutput`，把「第一个 text / 最后一个 text」的差异固化在名字里。
- 文档：README / modules README 的测试数、FEATURES 开关、目录结构、轮播/
  等高补齐描述、`/info` 说明全部与实现对齐。

### 第二轮评审核对（P0/P1/P2）

- `subagent-panel.ts`：单个模式的完成态也记录 `blockRanges`（整块可点）。
  以前只有并行/链式写区间，点单个子代理永远不弹结果窗。
- `subagent-data.ts`：新增 `childStateSignature()`（status / 四项 usage /
  model / errorMessage / stderr / stopReason），`childCacheSignature()` 与
  两个外层 `cacheKey()` 共用它。以前 `MultiAgentView` / `SubagentResultView`
  只拼 `status:in:out`，cacheRead / cacheWrite / stopReason 变化被外层缓存
  挡住，内层签名再全也跑不到。
- `assistant.ts`：`joinedFor()` 增加 finished 逃生口：结束时同一 150ms slot
  内的等长改写立即生效（以前可能永久停在旧拼接）。
- `user-message.ts`：`headingRewrite` 与 `userMessage` 解耦——关掉上色后用户
  消息的 h3~h6 仍会改写，与 README / theme.ts 的开关说明一致。
- `text.ts`：`contentFingerprint()` 的注释改成“采样指纹，未采样区的等长改写
  会碰撞”，并把这个上限钉进测试；不再宣称“等长改写一定失效”。
- `context-bar.ts`：上下文色条字形改为 **`▣` 占用 / `❑` 未占用**（原来是 `▣`/`□`：
  这个字体里 `▣` 占满一格、`□` 只有 5px 墨迹，看起来一格宽一格窄），并且
  **未占用格子用默认前景色**（不再固定 `90,90,90`）。
  状态栏行尾那一格如果是带颜色的方块字形，终端会把它画成默认前景色（米色）且
  选区取不到（截图逐像素核对：色条长度/对齐都对，只有最后一格变成
  `(235,219,178)`）。空槽与默认色一致后这个差异自然消失，色条也恢复与第一行
  严格右对齐（不再需要留 1 列空白）。
- 测试：162 → 167（单个模式点击弹窗、外层缓存失效（stopReason/cacheRead）、
  headingRewrite 开关组合、思考块结束同拍等长改写、色条空槽不上色）。


## [1.3.28] - 2026-11-22

### 一轮外部评审的核对与修正（五项真问题 + 四项小问题）

- `statusline.ts`：git 状态回调里 `revision` 原来在失败路径 bump 后直接
  `return`、成功路径又 bump 一次。现在只 bump 一次，两条路径都 `requestRender()`
  （失败会让 `main ↑2 *` 退回 `main`，不重绘就是陈旧帧）；`/cd` 后重置
  `gitStatusFailed`，新目录不继承旧目录 15s 的错误退避。
- `info-panel.ts`：`r` 刷新包 try/catch（与 `withBusy` 一致）——`/reload` 后
  ctx 守卫 getter 会抛，异常不能再从 `handleInput` 冒进 pi 的按键分发；
  会话名截断与下拉退格改按 code point（`Array.from`），不再切出半个代理对。
- `bash-exec.ts`：`MAX_EXEC_DISPLAY_BYTES` 现在是**真 UTF-8 字节**
  （之前按 `line.length` 算，25K 个 CJK 字符就被当成 50K，实际 ~75KB）；
  单行截尾与 `…` 硬切都不再落在代理对中间；运行态签名加入末行尾部 8 字符，
  CR 原地重写的进度行（`10%` → `20%`）不会再让缓存陈旧。
- `subagent-result-overlay.ts`：鼠标序列残片（分块投递的 `ESC [ < …`）改为
  放行，不再当按键消费掉；补上 X10 编码（`ESC [ M` + 3 字节）的识别。
- `subagent-block.ts`：`AgentBlockView.cacheKey()` 加入 `tailLines`。
- `panels.ts`：SGR 终止符只在 `ESC` 之后 40 字符内找，不再把正文里任意一个
  `m` 当序列结束。
- `tail.ts`：`moreHint` 只取第一行（折行会突破 `maxLines` 的高度保证，块高变化
  会让整个 transcript 跳动）。
- `startup.ts`：`.d.ts` 过滤改为忽略大小写，与 `EXTENSION_FILE_RE` 的 `/i` 对齐。
- `user-message.ts`：分隔线的前导缩进只认空格/Tab（与 CommonMark 一致）。
- 测试：154 → 159。新增 byte 口径 / 代理对截断 / `/reload` 后按 `r` / 弹窗
  鼠标残片 / `setPaddingX` 自有属性 五组断言。

## [1.3.27] - 2026-11-21

### 工程：测试与同步流程对齐 web-tools

- `extensions/ui-style.modules/tests/` → 仓库根 `tests/`：测试不再随部署下发到
  `~/.pi/agent/extensions/`（部署目录只留运行时文件）。测试数不变，仍 154 个。
- `scripts/sync-to-live.sh` 重写：默认 **dry-run**（exit 0=一致 / 2=有差异）、
  差异先打包到 `backups/`、同步后逐文件 `cmp` 校验、写 `.deployed-from`（commit + md5）。
  旧版是裸 `cp` + `rm -rf`，误跑一次就丢掉没提交的改动。
- 新增 `scripts/check-drift.sh`（仓库 ⇄ 部署目录一致性）与 `scripts/hooks/pre-commit`。
- `extensions/ui-style.ts` 顶部标注「真源在仓库、部署副本不要直接改」。
- `.gitignore` 增加 `backups/`。

## [1.3.26] - 2026-11-21

### 启动页的扩展清单去掉目录尾巴斜杠
- 之前目录形式的扩展（`extensions/subagent/index.ts`）显示成 `subagent/`，单文件形式
  显示成 `ui-style.ts`；pi 自己并不区分这两种布局，这个尾巴只会让人以为写错了。
  现在一律用 `basename`：`subagent`、`ui-style.ts`、`web-tools.ts`。
- 顺带删掉 `collectExtensionFilesIn` 里维护"文件 / 目录"类型的 `Map`（只为那个
  斜杠存在，现在成了纯开销）：少一层 Map 合并，扫描路径更直。
- 新增一条用例（共 154）：目录形式的扩展名不带 `/`。

## [1.3.25] - 2026-11-21

### 适配 pi 1.6.0 的破坏性更新：render() 返回 readonly string[]
pi 1.6.0 起 `Component.render()` 返回 `readonly string[]`，且 `Container` 在子组件
未变时**复用同一个数组**（`renderChildLines` → `sameLines`，`a === b` 走快路径）。
谁原地改写这个数组，pi 就会判定"没变"而画面冻住。

**审计结论：本扩展没有原地改写 render 输出的地方**，逐点核对过：

| 位置 | 处理 |
|---|---|
| `editor.ts` 圆角框 | `super.render()` 只读访问（`inner[i]` / `.length`），自己新建 `lines` ✅ |
| `assistant.ts` 补丁 | 读 `originalRender()` 结果、另建 `bodies` / `result` ✅ |
| `user-message.ts` 补丁 | 先 `.map()` 复制再删末尾空行 ✅ |
| `bash-exec.ts` | `loader.render()` 只读 + `.map()`；整框缓存命中返回旧数组但不改 ✅ |
| `summary-blocks.ts` / `skill-banner.ts` / `reading.ts` / `infobar.ts` | 只改内部状态后重画，不碰 render 输出 ✅ |
| `panels.ts` / `tail.ts` / `subagent-*` / `info-panel.ts` / `startup.ts` / `statusline.ts` | `lines.push` 全是本帧新建的数组 ✅ |

顺带修掉一处**类型上的**隐患：`panels.ts` 的 `EditCallView.render()` 在没有 body 时
把 `header.render()` 的数组原样交出去（1.6 下是 `readonly`），现在一律 `[...lines]`。

- `CachedView`（`tail.ts`）补上约定说明：缓存命中可以返回同一实例，但内容一变必须换新数组。
- README 增补「只读 render」的开发约定（含"要改先复制"）。
- 新增 3 个回归测试（共 153）：
  1. 补丁点（用户消息 / 助手消息 / `!` 命令框）改内容后，**上一次返回的数组内容必须不变**；
  2. `CachedView` 内容未变复用同一实例、内容一变换新数组且旧快照不被改写；
  3. 真实 `Container` 场景：无变化时复用数组、追加输出后重画且旧数组不变。

测试全部跑在 pi 1.6.0 上（150 → 153 通过）。

## [1.3.24] - 2026-11-20

### web 面板的 4 行窗口压掉段落空行
- 抓取的正文开头常是「`# 标题` / 空行 / `来源：…` / 空行 / `## 小节`」，4 行窗口里
  塞两个空行就等于只剩 2 行内容。现在窗口内跳过空白行，4 行全部装内容。
- 只影响**预览窗口**：展开态仍是完整原文（保留排版），标题的 `· N 行` 口径不变。
- web_fetch 的窗口继续显示原始 Markdown（不做渲染）。

## [1.3.23] - 2026-11-20

### web_fetch 也是同一套面板；标题改成「搜索中/搜索结果」「抓取中/抓取结果」
```
 󰜏 搜索中 ·  1.2s              抓取结果 ·  2.6s · 42 行
   ⎿  DeepSeek V4 发布            ⎿  https://example.com/article
      搜索“…” · 5 条结果              # 页面标题
```
- `web_search` / `web_fetch` 共用 `webToolPanel`：图标 + 着色标题 + 时钟 + `· N 行`；query / URL 与结果合成统一 4 行内容窗口，展开也使用同一内容源。
- `PanelHeaderSpec` 新增 `labelWhen: { running, done }`：标题随状态变
  （「搜索中」→「搜索结果」、「抓取中」→「抓取结果」）。历史回放（`startedAt`
  缺失）一律按已完成显示，不会闪一下"XX中"；其它面板没有 `labelWhen`，行为不变。
- 窗口内容：运行中取尾部（滚动），完成态与其它工具共用统一 visual-row 窗口；隐藏时提示置顶 + 3 个尾部正文；高度恒定 4 行。
- 空结果 / 无内容 / 失败各有占位：`(无结果)`、`(无内容)`、错误文本转红。

## [1.3.22] - 2026-11-20

### web_search 有了和其它工具一致的专用面板
```
 󰜏 搜索 ·  1.2s · 12 行
   ⎿  DeepSeek V4 site:github.com
      搜索“…” · 5 条结果（按相关性排序）
      1. 第一条
```
- 标题行复用 `PanelHeaderView`：Nerd Font 网络图标（U+F070F，代理对，1 列宽）
  + `搜索` + 时钟耗时 + 完成后 `· N 行`，配色用 `ACCENT_CYAN`（与「读取」同色系：
  都是读外部内容）。
- query/URL 不进入标题，也不另画参数行；它作为统一内容窗口首部输入，与结果正文共同计 visual rows。
- 正文是统一 **4 行窗口**：完成态隐藏时为提示 + 3 个尾部 visual rows，运行中取尾部；query/URL 已在同一内容源中，不会出现第二个 `⎿`。
- 展开（点击 / ctrl+o）走和其它工具一样的 `⎿` 全量预览；空结果显示 `(无结果)`，
  失败显示错误文本。
- `ICON_WEB` 继续来自 `theme.ts`；窗口行数由共享 `contentWindowRows` 统一管理。

## [1.3.21] - 2026-11-20

### 子代理结论弹窗改为 markdown 渲染
- 之前弹窗里是 `childResultText()` 的**原始文本**：`## 结论` 显示成带 `##` 的一行、
  `**粗体**` 带着星号、代码块带着 ``` 符号、列表缩进也乱。
- 改用 pi-tui 的 `Markdown` 组件渲染，主题由弹窗自己的 pi Theme 拼出
  （`mdHeading`/`mdCode`/`mdListBullet`… 与 pi 渲染助手消息同一套 token），
  所以观感与正文一致；代码块沿用 pi 的 `highlightCode` 语法高亮。
- 弹窗宽度改为按**渲染后**的最长行计算：原文里的 `**`/``` 会把盒子撑宽，
  而代码块缩进又会把行挤出边界（之前用原文长度算）。
- markdown 渲染异常时退回原来的原文折行，弹窗不会打不开。

## [1.3.20] - 2026-11-20

### 会话创建时间拆成两行，窄面板也能完整显示
- 之前一行放 `2026年11月19日 10时00分00秒`，在默认内宽（54）下会被截断成 `… 19日`。
  现在拆两行：
  ```
  创建  2026年11月19日
        10时00分00秒    分支  12 条目
  ```
  第二行用**空标签**（只留标签列空白）与第一行的值对齐，并把「分支」挪到同一行，
  不多占行数。
- `core` 新增 `formatDateOnly` / `formatTimeOnly`（`formatDateTime` 现在由两者拼成）；
  无效时间统一返回 `--`，日期与时刻都会补零（`2026年01月05日` / `03时07分09秒`）。
- `cellText`：空标签不再输出一对无用的 ANSI 色码。
- 拿不到创建时间时退回原来的一行（`创建 <相对时长>  分支 N 条目`）。

## [1.3.19] - 2026-11-20

### 信息面板显示会话创建的具体日期时间
- 「概览」里的 `时长`（相对时长）改成 **`创建`**：显示会话创建的具体时刻
  `2026年11月19日 10时00分00秒`（本地时区）。
- 新增 `core.formatDateTime(ms)`：补零到 `xxxx年xx月xx日 hh时mm分ss秒`；
  时间无效（undefined / 0 / NaN）返回 `--`，不显示 `Invalid Date`。
- `SessionStats` 增加 `createdAt`（毫秒时间戳），由可选 `createdAt` 参数填充；
  拿不到创建时间时退回相对时长 `wallMs`（不伪造时间点）。
- 上一版的 `sessionAgeMs`（创建→现在）保留：仍用于"会话已开多久"这类场景。

## [1.3.18] - 2026-11-20

### 信息面板的「时长」改成会话创建到现在
- 之前用 `wallMs`（首条 → 最后一条），只反映"消息跨度"，不含开场前的空闲、
  也不含最后一条之后的思考时间。现在新增 `SessionStats.sessionAgeMs`：
  **会话创建 → 现在**，取自会话文件 header 的 `timestamp`。
- 新增 `sessionCreatedAt(manager)` 解析 header 时间（拿不到 / 坏值 / 抛错都返回
  `undefined`，不伪造"从 1970 开始"的时长）。
- 信息面板：`sessionAgeMs > 0` 用它，否则退回 `wallMs`（老会话没有 header 时不显示假数据）。
- `wallMs` / `activeMs` 语义不变（仍是"消息跨度"与"生成/执行累计"），三者在
  `session-stats.ts` 顶部注释里各自说明用途。

## [1.3.17] - 2026-11-20

### 一轮代码审查修复：回放计时、弹窗交互、缓存与边界
- **历史回放的工具面板不再显示 `0ms`**：pi 回放时先以 `isPartial=true` 构造再立刻结束，
  本地时钟只跨一帧；现在低于一帧阈值时优先使用持久化的 `durationMs`。
- **子代理结果弹窗**：滚动/按键消费后主动 `requestRender`（普通模式不再"滚了但不重绘"）；
  实现 `handleMouse` 让 fullscreen 下滚轮也由弹窗接管；窄终端宽度不再超过终端；
  失败/中止时显示错误证据；`session_shutdown` 与 `ui.custom` 失败时释放打开守卫。
- **子代理面板**：运行中块的缓存签名加入动画帧（计时/扫光不再冻结）；链式/并行展开
  真正传给 `AgentBlockView`；缓存签名补齐 model / 缓存 token / 错误证据。
- **启动页**：删除不存在的 `ctx.getSystemPromptOptions()` 分支（之前永远拿不到、还会
  列出 pi 实际未加载的资源）；缓存 key 统一用规范化 cwd，限制条目数；扫描加全局 fs
  并发上限；复用 `firstContextFile` 的 stat 结果；`PI_CODING_AGENT_DIR=~/x` 正确展开。
- **信息面板**：viewport 扣掉 overlay margin（底边框/Esc 提示不再被裁）；关闭后飞行中的
  异步回调不再写状态；异步链补兜底 `catch`；下拉过滤无匹配时不再回退全量；改名草稿
  横向滚动保证光标可见；resize 后行数取最新值。
- **状态栏 / 信息条**：状态栏加按数据版本 + 宽度的渲染缓存；命中率文案统一用
  `hitRateText`；截断后恢复加粗；信息条 tick 快照改为 100ms 粒度（动画不再掉到 1fps）。
- **其它**：压缩中指示只在构造时拆一次原文；摘要 token 缓存改用完整文本 key；`!` 命令
  展开态不再把单行硬切到 256 字符、提示改为 "to collapse"；围栏行删除在
  `codeBlockIndent` 为空时自动停用；实时尾窗给光标预留 1 列；Windows 盘符根不再被
  误缩成 `~`；同名/自重叠 edit 预览的唯一性判断与 pi 对齐。
- 新增回归测试：回放计时、满宽光标、阅读辅助方向、edit 路径/自重叠、摘要窗口等。

## [1.3.16] - 2026-11-19

### 结果弹窗：一次 Esc 就关；滚轮/鼠标/键盘全归弹窗
- **修"要按两次 Esc"**：一次物理点击 pi 会先发 `press`、release 时再发 `click`，
  结果弹窗被打开两次，所以要关两次。现在只认 `press`，并加"已有弹窗就忽略"的守卫。
- **鼠标滚轮滚动弹窗**：弹窗打开期间接管终端输入——
  - 滚轮（SGR `64`/`65`，含修饰键）→ 弹窗上下滚（1 档 = 3 行），并消费；
  - 其它鼠标事件（点击/拖拽）→ 消费（模态，不落到 transcript）；
  - `Esc`/`q` → 关闭；滚动键 → 弹窗滚动；其它键 → 消费；
  - **`Ctrl+C` 放行**（弹窗开着也要能中断 agent）。

## [1.3.15] - 2026-11-19

### 子代理结果弹窗改成真正的模态层
- 之前只靠组件的 `handleInput`，而 overlay 的焦点会被鼠标事件抢走 —— 于是"鼠标不在
  窗口上时 Esc 无效"。现在用**扩展级终端输入监听**（`ctx.ui.onTerminalInput`，在焦点
  分发之前跑）让弹窗独占键盘：
  - `Esc` / `q` → 关闭并消费；
  - 滚动键（↑↓ PgUp PgDn j k g G）→ 交给弹窗滚动并消费；
  - 其它按键 → 一律消费（模态，不会漏进输入框）；
  - **鼠标序列与 Ctrl+C 放行**（否则 pi 收不到点击/滚轮，也无法中断 agent）。
- 兜底：`ui.onTerminalInput` 不存在时退回 `tui.addInputListener`。
- 关闭时摘掉监听，重复按键无副作用。

## [1.3.14] - 2026-11-19

### 子代理结果弹窗：按内容自动定尺寸 + 一定能关
- **尺寸自适应**：宽度取结论最长一行（夹在 28~100 列），高度按内容行数（上限
  终端高度 - 2，超出才滚动）。短结论不再占用 72% 宽的大框。
- **关闭可靠**：原来只依赖组件的 `handleInput`（overlay 焦点可能被鼠标事件抢走）。
  现在额外挂一个 TUI 级 `addInputListener`（在焦点分发**之前**跑），`Esc`/`q`
  一定关得掉并消费掉按键；关闭时摘掉监听、重复按键无副作用。
- 弹窗内容取「最后一条 assistant 的最后一个 text 块」（只显示结论，不含过程）。

## [1.3.13] - 2026-11-19

### 完成后点击子代理 → 弹出"只含结论"的只读窗口
- 新增 `subagent-result-overlay.ts`：点击已结束的子代理块，弹出一个圆角只读窗口，
  只显示**它返回给主 agent 的结论**（不含执行过程、工具调用、中间叙述）。
  - 标题：`\uF4BE 名称 · ⏱ 耗时 · ✔`（状态标记沿用块标题那套颜色）
  - 内容按宽度折行，`↑↓ / PgUp PgDn / j k / g G` 滚动、`Esc / q` 关闭；
    行宽严格一致（边框闭环），高度稳定不随结论长短跳动。
- 拦截方式：pi 的 `MouseRegion.handleMouse` 会**先把事件转发给子组件**，所以
  `SubagentResultView` 实现 `handleMouse`，按上次 render 记录的行区间判断"点了哪个
  子代理"，返回 `{ handled: true }` 阻止冒泡到 pi 的"点击展开"。滚轮不拦。
- 结论取法：**最后一条 assistant 消息的最后一个 text 块**（弹窗用途是"只看结果"）。
  注意它和 `childFinalOutput()` 不同——后者为对齐 pi 的 `getFinalOutput()` 取第一个
  text（一条消息里"先说明 → 调工具 → 结论"时会拿到前言）。
- `ctx.ui` 只能从事件里取，`captureOverlayUi()` 在 `session_start` 存引用；测试用
  `setOverlayUiForTest()` 注入。

## [1.3.12] - 2026-11-19

### 运行中的并行块也能展开（Ctrl+O 与鼠标点击）
- `MultiAgentView` 之前把 `expanded` 写死为 `false`，所以**运行中**点鼠标或按 Ctrl+O
  都没有任何反应（两者走的都是 pi 的 `setExpanded`），只有结束后展开才看得出效果。
  现在把 `options.expanded` 传进去：
  - 折叠：显示前 3 个子代理 + `… 还有 N 个子代理（Ctrl+O 展开全部）`
  - 展开：显示全部子代理、无省略提示；并行块执行内容窗口也从 2 行放宽到 4 行
- 展开态同时进缓存键，切换时不会命中旧渲染。

## [1.3.11] - 2026-11-19

### 并行子代理：去掉轮播，固定前 3 个 + 2 行执行内容窗口
- **不再轮播**：删掉 2.5s 相位与等高补齐。窗口固定显示**前 3 个子代理**，
  其后一行 `… 还有 N 个子代理（Ctrl+O 展开全部）`；`Ctrl+O` 仍可展开全部。
  （轮播每换一屏内容整体变一次、屏幕跟着重排，读起来很吵。）
- **任务完整显示**：每个子代理的 `「任务」` 不再截断。
- **执行内容窗口 2 行**（`PARALLEL_TAIL_LINES`）：一屏要放 3 块，比单个/链式的
  4 行更矮；底行状态（token · 模型 · 思考 · 命中率）照旧。
- 副作用：不再为了"量高度"把窗口外的块也渲染一遍——8 个任务只渲染 3 块。

## [1.3.10] - 2026-11-19

### 复盘（第二轮）修复
- **`thinkingTimings` 淘汰死循环**：Map 里全是"正在计时"的记录时一条也删不掉、越过 500
  上限后无限增长（每条还拖着 `ThinkingPreviewView`）。现在找不到可淘汰的就兜底删最早一条。
- **`compactionRecord` 回退**：id 未命中时不再回退"最近一次压缩"，否则重放历史会话会让
  老块显示新一次的耗时（与"历史回放无真实耗时就不显示"矛盾）。
- **压缩原文未释放**：`finish()` 里清空 `source`（长会话可达数百 KB）。
- **精确模式匹配语义**：`+path` / `-path` 改为按 pi 的 `matchesAnyExactPattern` 语义比对
  相对路径 / 绝对路径 / SKILL.md 的父目录，**不再按 basename/技能名比对**——
  以前 `-commit` 会误伤任意目录下同名技能。
- **块缓存签名补 `model`**：pi 若在消息之后补写 `details.model`，底行不会永久缺模型名。
- **会话统计周期兜底**：增量续算只校验最后一个 entry，挡不住历史条目被就地改写；
  每 20 次调用做一次全量重算。
- `levels.supportedThinkingLevels` 加版本锚点注释（pi 未导出该规则，1.5.2 对照）。

### 性能
- `shimmerText` 的 SGR 按「色 + 量化比例(64 档)」缓存（实测 2000 次调用 ~6ms）。
- `branchTitle` 的 `estimateTokens` 按内容指纹缓存。
- `LsBoxView` 直接收源行数组，去掉每帧 `join("\n")` → `split("\n")` 往返。
- `ThinkingPreviewView` 的 `slice/map/join` 按 150ms 刷新槽缓存。
- `shortenPathLine` 改为从右向左**单次**累加宽度（原来每轮 slice+join 是 O(n²)）。
- `statusline` 的 `formatCwd` / 目录行按 cwd 与宽度缓存（原来每帧重算）。
- `startup` 的技能/扩展 root 扫描改为并行。
- 抽出 `shouldHideEarlyMs()`，三处「首帧 <16ms 不显示」共用。
- 命中率文案统一为 `hitRateText()`（原来块底行与状态行各写一份）。

## [1.3.9] - 2026-11-19

### 压缩文案按触发原因区分（手动 / 阈值自动 / 溢出压缩）
pi 的三条压缩路径共用同一套渲染与事件，只是 `reason` 不同。现在文案跟着走：

| reason | 进行中 | 完成 |
|---|---|---|
| `manual` | `压缩上下文中` | `压缩完成` |
| `threshold`（阈值触发） | `自动压缩中` | `自动压缩完成` |
| `overflow`（溢出压缩） | `溢出压缩中` | `溢出压缩完成` |

- 压缩块标题、块标题（完成后）、输入框指示三处统一按 `reason` 出文案；
  对比信息与耗时不变：`\uF0CFF 自动压缩完成 · 12k → 4k tokens（-68%） · ⏱ 1.8s`。
- `CompactionReason` / `compactionLabel()` / 当前 reason 的共享状态放在 `core`（text 层）：
  `summary-blocks` 在事件里写，`editor` 的 `Loader` 补丁读（它拿不到结构化 reason）。
- 历史回放（没有本地记录）仍按手动文案显示，不编造来源。

## [1.3.8] - 2026-11-19

### 输入框内的压缩/摘要指示去掉时钟与耗时
- 输入框那一行只保留 **月相 + 呼吸文案**（`🌕 压缩上下文中` / `🌕 摘要生成中`）：
  它紧贴输入框，数字跳动会干扰打字。
- 耗时只在**压缩块标题**上展示：`\uF0CFF 压缩中 · ⏱ 1.8s`（紫色 + 整行扫光）。

## [1.3.7] - 2026-11-19

### 压缩的两处计时统一配色与动画
- 抽出 `core.liveTitle(icon, label, accent, startedAt, elapsedMs)`：图标 + 文案 +
  行尾 `⏱ 耗时`，**整行一起扫光**（耗时也在扫光带里），首帧 <16ms 不拼耗时。
- 压缩块标题与输入框状态指示都改用它，因此两处是**同一支紫色 + 同一套扫光**：
  - `\uF0CFF 压缩中 · ⏱ 1.8s`
  - `🌕 压缩上下文中 · ⏱ 1.8s`
- 之前输入框那处用灰色（`MUTED`）且耗时不在动画里，看着像贴上去的一截；现已统一。

## [1.3.6] - 2026-11-19

### 压缩执行时也显示时钟与耗时
- 压缩中的两处指示都补上行尾 `⏱ 耗时`（首帧 <16ms 不显示，避免闪一下 "0ms"，
  与 `liveClockText` 同口径）：
  - transcript/输入框上方的压缩块：`\uF0CFF 压缩中 · ⏱ 1.8s`（标题扫光，耗时在扫光外）
  - 输入框内的状态指示：`🌕 压缩上下文中 · ⏱ 2.6s`（月相 + 呼吸 + 耗时）

## [1.3.5] - 2026-11-19

### 压缩指示器也换成「压缩上下文中」（同款月相 + 呼吸）
- 上一版只处理了 `/tree` 的分支摘要指示器；压缩时 pi 的 `CompactionStatusIndicator`
  仍是英文 `Compacting context... (esc to cancel)`。现在两者共用同一套补丁
  （`patchSummaryStatusIndicators`）：
  - `kind === "branchSummary"` → `🌕 摘要生成中`
  - `kind === "compaction"` → `🌕 压缩上下文中`
- 这两个指示器**不显示时钟/耗时**（动画只有月相 + 呼吸文字）；耗时只出现在
  压缩完成后的摘要块里。
- 其它 Loader（普通加载、重试倒计时）不受影响。

## [1.3.4] - 2026-11-19

### `/tree` 分支摘要指示器：换成「摘要生成中」+ 工作中同款动画
- pi 生成分支摘要时挂的 `BranchSummaryStatusIndicator` 文案固定是
  `Summarizing branch... (esc to cancel)`，且该类**没有导出**，改不到实例。
  改为在它的基类 `Loader.prototype.updateDisplay` 上打补丁：只对
  `kind === "branchSummary"` 的实例生效——文案换成我们「工作中」那套**呼吸文字**
  （`摘要生成中`），spinner 换成月相、节拍换成 `WORKING_INTERVAL_MS`，与正常生成
  时完全一致。其它 Loader（普通加载、压缩指示）原样不动。
- 补丁在工厂期与每个 `session_start` 重打（幂等），`session_shutdown` 恢复原型
  ——否则 `/reload` 时旧闭包会一直挂在 `Loader` 上。

## [1.3.3] - 2026-11-19

### 摘要块：耗时、滚动原文、前后对比
- **压缩块标题只在有真实耗时时带时钟**：历史回放没有本地记录就不显示耗时（pi 的
  `CompactionEntry` 不落盘耗时，只能在本进程内用 `session_before_compact` /
  `session_compact` 现场测并**按 entry id** 记录）。
- **压缩完成显示前后大小对比**：`12k → 4.1k tokens（-67%）`。压缩前取
  `tokensBefore`；压缩后用 pi 的 `estimateTokens` 对压缩后的会话投影求和
  （与 pi 内部 `estimatedTokensAfter` 同口径），拿不到就只显示压缩前。
- **压缩中的 5 行窗口自动下滚**：原文来自 `preparation.messagesToSummarize`，
  窗口每 350ms 下滚一行（`SUMMARY_SCROLL_MS`），滚到底停在尾部；上下都有
  `… 上面还有 N 行` / `… 下面还有 N 行` 提示且不占窗口额度。
- **压缩块标题色改成紫**（与分支摘要统一，都是"上下文被改写"的元事件），不再用蓝。
- **分支摘要去掉时钟**，改成显示摘要大小：`\uF4CA 分支摘要 · from 3c9c3f06 · 摘要 13 tokens`。
  注意 pi-ai 的 `estimateTokens` 对 assistant 只认 block 数组的 content
  （传字符串会得 0），已显式包成 text 块并加测试防止回归。

## [1.3.2] - 2026-11-19

### 新功能：压缩摘要 / 分支摘要块统一视觉
- 给 pi 的 `CompactionSummaryMessageComponent` / `BranchSummaryMessageComponent` 打原型补丁
  （`summary-blocks.ts`），去掉默认的整块背景与 `[compaction]` / `[branch]` 标签：
  - 压缩：`\uF0CFF 压缩完成 · 压缩前 12k tokens · ⏱ 1.8s`
  - 分支：`\uF4CA 分支摘要 · from a1b2c3d4`
  - 正文用 `⎿` 连接、**固定 5 行窗口**（看头部，超出提示 `还有 N 行（Ctrl+O 展开）`），
    展开态给全文并按宽度折行；点击块同样可切换。
- 压缩**进行中**补一个同款标题的指示（widget 挂在输入框上方，`压缩中` + 扫光 + 耗时），
  由 `session_before_compact` / `session_compact` / `session_compact_failed` 驱动。
  **限制**：pi 在压缩期间只显示 "Compacting context..." 的 spinner，既不暴露组件也不
  暴露流式摘要文本（内部 `streamFn(...).result()` 一次拿完），所以"压缩中"只能给标题，
  摘要正文要等完成态。

### 测试
- 125 → 127：摘要块的图标/标题/5 行窗口/展开全文/无默认标签/窄终端不超宽，
  以及压缩中指示的事件接线。

## [1.3.1] - 2026-11-19

### 修复（复盘发现的边界 bug）
- **并行同名 agent 的计时/尾窗互相覆盖**：`childKey` 原来是 `step ?? agent`，并行传两个
  同名 agent（如两个 scout）时 key 相同，`state.clocks` / `state.windows` 共享——第一个
  结束后第二个的耗时被定格、两块显示同一份滚动输出。改为**按结果数组下标**做键。
- **折叠预览的「还有 N 行」会丢**：`headLinesOfTexts` 在 head 被 maxLines 截断时仍会
  裁掉尾部空行（那是文本**中间**的空行）并扣减 total，实测 8 行文本第 5 行是空行时
  `remaining` 从 4 变成 0。现在只有 head 覆盖全文时才裁。
- **展开态长行被 `…` 永久截断**：`conclusionLines` 展开态只 `split("\n")` 不折行，长结论/
  失败证据超过终端宽度就被 `truncateToWidth` 切掉。改为按 contentWidth 折行（失败证据同样）。
- **单行超长输出末尾带换行时尾窗变空**：`cleanedTailText` 的切点落在末尾换行之后，
  返回空串 → 面板明明有输出却显示「执行中...」。
- **`git status` 的 pending 可能永久卡住**：cwd 变化时没清 `pending`，旧请求的回调又
  早退不清，之后不再发新请求。
- **`!` 命令运行中首帧显示 `0ms`**：抽出 `core.liveClockText()`（<16ms 且未结束不显示），
  `bash-exec` 与子代理块共用。
- **`assistant` 空消息未记录行数**：`renderStyled` 的 0 行分支没有 `recordRenderedLines`，
  空回复时 `lastAssistantRenderLines()` 会留着上一条的行数，「跳回回复开头」可能误跳。
- **信息面板下拉可能落到视口外**：`revealFocus` 只看焦点行，不看它后面的内联下拉。

### 性能
- **子代理块每帧重复全量遍历**：`childActivityText` 按 `messages` 引用 + 长度 + 末条消息
  缓存；块渲染结果按内容签名缓存（`state.blockCache`），8 个任务时不再每帧重渲全部块。
- **状态栏统计**：`createSessionStatsComputer()` 只累加新增条目（分支 append-only），
  `Date.parse` 按 entry 对象 + 时间戳字符串缓存；长会话下每次刷新的成本从 O(全部条目)
  降到 O(新增条目)。
- 其余：`fitToWidth` 统一状态栏/信息面板的行对齐；`normalizeNewlines` 统一三处换行归一。

### 清理
- 删掉 4 个空 `import { } from "node:path"`。
- 删掉只剩测试在用的死导出（`statusIcon` / `childHeaderPlain` / `childHeaderText` /
  `panelTitle` / `parallelStatusText` / `ICON_THINK` / `ICON_CACHE` / `RESULT_TASK_ITEMS`），
  并把对应测试改成验证仍在用的 `statusMark` / `conclusionHead` / `childFinalOutput` 等。
- `PANEL_SPECS` 与 `PANEL_FACTORIES` 去重：只有 write/edit/ls 登记为特殊面板，其余自动生成。
- `info-panel` 的模型 key 统一走 `modelKey()`；删掉 `BarStyle` 的备用字形分支；
  删掉 `mark as never` 与几个一行包装函数；清掉孤儿注释。

### 结构
- `core.ts`（1263 行）拆成 `theme.ts`（配色/图标/对齐/扫光）、`text.ts`（格式化/ANSI/
  折叠预览/上下文缓存/动画节拍）、`tail.ts`（CachedView / LiveTailView /
  IndentedPreviewView）；`core.ts` 只做 `export *`，其它模块 import 路径不变。
  `path-text.ts` 只由 `core.ts` 聚合一次（拆分时曾在 `theme.ts` 里重复 re-export）。

### 文档
- 测试数同步为 124（仓库 README 与 `ui-style.modules/README.md`）。
- `ExtensionStatusText` 类注释与实现对齐（基线存插入序、只对输出副本排序）。

## [1.3.0] - 2026-11-19

### 新功能：子代理面板（subagent 工具）
把 pi 自带 subagent 扩展的「✔✘⏳ + ─── Step ───」默认渲染收进本扩展的统一视觉
（Nerd Font 图标 + 着色标题 + `⎿` 滚动窗口 + BlockClock 计时），支持单个 / 并行 /
链式三种模式。拆成三层：`subagent-data.ts`（纯函数）→ `subagent-block.ts`（块渲染）
→ `subagent-panel.ts`（窗口与入口）。

- **每个块 = 缩小版单个 agent**：块标题（`\uF4BE 名称 · ⏱ 耗时 · 状态标记`，运行中整行
  扫光）→ 黄色 `「任务」`（完整显示，含链式的 `{previous}`，段落空行压缩）→ 4 行滚动
  输出（运行中，末行 `▍`）或结论头 4 行 + `还有 N 行`（完成）→ 过程摘要/过程列表 →
  底行（token · 模型 · 思考强度 · 命中率）。`Ctrl+O` 展开全文与工具调用过程。
- **单个模式不做两级结构**：标题已含名称，不再来一层 `⎿ \uF4BE ⏳ 名称`。
- **并行**：固定窗口 3 个块 + 每 2.5s 轮播（环绕），`还有 N 个子代理` 提示；窗口内块
  等高补齐，轮播时整屏不跳。**不使用定时器**：相位由 `Date.now()` 算，搭 pi 自己的帧。
- **链式**：只显示当前这一步（有 running 显示它，否则第一个 pending，都结束显示最后
  一步），块标题保留 `1. / 2. / 3.` 编号。
- **进度点**：`●` 实心=有结果（绿成功、红失败）、`○` 空心=没结果（黄执行中、灰未开始）。
  全 1 列宽、非 emoji、点位固定。链式按 `args.chain.length` 一次画满（`details.results`
  是执行一步才长一个的）。
- **状态行**：块顶部一行兼做进度与汇总（`●●● 3/4 完成 · 1 失败 · in 5.4k · out 600 ·
  cache 80.0%`），命中率与底行同一套档位色；不再有独立的 `Total` 行。
- 修过的问题：`renderCall` 写死 running 导致结束后标题一直扫光、耗时一直涨；状态标记
  慢一帧（改为惰性读 `state.mark`）；等高补齐把链式补出一大片空白；轮播定时器导致
  8 任务时"屏幕闪一下"（已删除定时器）。

### 代码质量：原型补丁统一 + 一轮 bug 修复
- `core.ts` 新增 `patchPrototypeSlots` / `unpatchPrototypeSlots`（幂等 patch、按槽位
  所有权恢复、任何路径都清标志），assistant / skill-banner / bash-exec / user-message
  四处共用，删掉三套语义各异的哨兵逻辑。
- `core.ts`：`trimTrailingBlanks` 收敛两处尾部空行裁剪；新增 `chromeLine`；`tailVisualRows`
  改反向收集 + 一次 reverse；`LiveTailView` 新增 `indent` / `firstConnector` 选项。
- `panels.ts`：抽 `resetOnArgsChange`；diff 归一化提前到赋值时并缓存行；partial 输出从
  尾部累加（不再全量 join）；`cleanedTailText` 回扫限 40 字符。
- `info-panel.ts`：`withBusy()` 收敛三处 busy 拷贝；`attachListHandlers()` 收敛下拉回调。
- `session-stats.ts`：合并为单遍遍历（每条 entry 只 `Date.parse` 一次）。
- `editor.ts`：`BORDER_INSET` 常量消除三处硬编码。
- `infobar.ts`：tick 按"显示值快照"去重，没变不请求重绘；参数估算加 8KB 块级预算。
- `startup.ts`：技能递归同层并行、扩展入口探测短路、MCP 去重改 Set。

### 修复
- `panels.ts`：`hintOptions` 死代码导致自定义 `app.tools.expand` 键位提示不生效。
- `session-stats.ts`：无 timestamp 的 user 消息会把「上轮结束→现在」虚增进 `activeMs`。
- `info-panel.ts`：编辑态按 →/End/Ctrl+E/Delete 不清全选态；下拉鼠标转发 x 偏移少 2 列
  （漏 `ROW_PREFIX_WIDTH`）；`busy` 有微任务窗口导致连按 Enter 可重入并发 `setModel`。
- `edit-preview.ts`：FIFO/设备文件会让预览永久卡死（加 `info.isFile()`）；唯一性判断改
  单次扫描。
- `startup.ts`：非 git 目录下祖先 `.agents/skills` 被跳过；`~\foo` 展开残留反斜杠。
- `statusline.ts`：git 异步回调把旧 cwd 的结果写进新 cwd 的缓存槽；失败时多余的重绘。
- `user-message.ts`：`\uE370` 图标插在引用/标题/列表前缀之后，污染块结构。
- `path-text.ts`：`shortenHome` 在 Linux 上把 `/HOME/x` 误缩成 `~/x`；`toLowerCase()` 改变
  长度时 `slice` 错位。抽出纯函数 `stripHomePrefix(path, home, caseInsensitive)` 便于单测。
- `reading.ts`：跳回回复开头可能落到历史消息（同毫秒 timestamp / 历史重渲染）。
- `context-bar.ts`：填充格数与格子颜色档位错位（统一按中点口径）。
- `core.ts`：`LiveTailView.snapshot` 空文本边界判断不对称。

### 测试
- 97 → 120 个用例：原型补丁助手、`activeMs` 缺口、进度点颜色/间距、链式窗口选择、
  并行轮播相位、任务不丢字、任务区无空行、链式任务完整、等高补齐不产生空白等。
- `tests/static-check.mjs`：修展开运算符 `...name` 被误判成未使用的误报。

## [1.2.0] - 2026-11-17

### 会话信息面板改版（`alt+i`）
- 「概览」保留会话名 / 模型 / 思考强度（可改）+ 会话总时长 / 分支 / 目录；
  「加载」显示当前会话已启用的技能 / 扩展 / MCP（`startup.ts` 共享扫描）。
- 移除面板里的 token / 费用 / 上下文占用：这些数字由信息条与状态栏常驻显示，
  面板改为低频信息与资源清单。
- 修复鼠标命中：`‹ ›`、模型/思考值、会话名光标都补上了边框的 2 列偏移；
  点标题栏/底边框不再误触发内容行操作。
- 下拉打开时滚轮滚动下拉项，不再滚外层面板；下拉顶/中/底边框等宽。
- 底边框的成功/失败提示恢复颜色；切换模型 busy 时仍可用 Esc/q 关闭。
- 当前模型不在可切换列表时（`modelIndex = -1`），`←→` 不再跳过第一项。

### 修复
- **思考预览只显示最后一段**：`ThinkingPreviewView.cacheKey()` 不再调用会写状态的
  `snapshot()`，多段连续 thinking 在运行中会正确 join 并显示「上面还有内容」。
- **`!` 命令单条超长行**：修正字节上限对最后一行的豁免，并增加单行长度 +
  换行后可视行数封顶，折叠/展开都不会再爆出无界行数。
- **`bash-exec` 异常回退后的孤儿视图**：catch 分支清理 `__piExecView`，下次重新挂载。
- **`formatIndentedPreview` 忽略 `options.keyHint`**：自定义键位提示现在生效。
- **阅读辅助行数 key**：优先使用 pi-ai message 的数字 timestamp；历史消息也能记录，
  `resume`/重渲染后跳转不再依赖偶然的 key 0。
- **启动资源扫描**：
  - `promptOptions.contextFiles / skills` 为空数组时视为权威空结果，不再回退到扫盘；
  - 已有 promptOptions 时跳过对应磁盘扫描；
  - 启动页与信息面板共享 in-flight Promise，首次打开只扫一次；
  - 信息面板 `r` 用 `force` 真正重扫技能/扩展/MCP；
  - 扩展收集复用 Dirent 已得到的类型，避免二次全量 stat；
  - 新增技能后不带 force 仍读缓存，force 后才刷新。
- **用户消息 render 缓存**：按宽度/文本/padding 缓存行变换，并 patch `invalidate()`
  清缓存，长会话每帧不再重复跑逐行正则。
- **动画 tick 异常隔离**：单个 listener 抛错不再变成 uncaught exception。
- **上下文占用缓存 key** 增加 provider，避免同 id 不同 provider 命中错误缓存。
- `formatDuration` / `formatTokens` 边界修正（`59.96s`、`999999`）。
- 实时尾窗切片避开半个 ANSI 序列与代理对；`tailVisualRows` 切尾避开孤立 surrogate。

### 重构 / 清理
- 拆出 `edit-preview.ts`（参数归一、fuzzy/唯一/重叠匹配、unified diff），并补独立单测。
- 路径缩短统一为 `path-text.shortenPathLine()`，删除 `core.summarizePath` 与
  `info-panel.shortenForPanel`。
- 删除生产 dead code：`core.str` / `tailLines`、`context-bar.hitRateRgb`、
  `info-panel.centerIn` / `levelIndex` / `BuildOptions.message`。
- `RuntimePrototype.timestamp` 类型改为 `string | number`，并补 `__piAssistantStyleTimestamp`。
- `static-check.mjs` 增加「import 了但正文未使用」检查，并清掉全部未使用 import。
- edit 预览不再对每个 edit 重新 normalize 整个文件（O(edits × 文件大小) → O(文件大小)）。
- 文档同步：信息面板内容、`alt+i` 说明、测试数量、LIVE_TAIL_CHARS / git TTL / 汇率注释。

### 测试
- 85 个测试：新增多段 thinking 预览、`!` 超长行、下拉滚轮、keyHint 覆盖、
  鼠标左右箭头/标题栏/底边框、窄终端面板、promptOptions 空数组与 force 重扫、
  edit-preview 语义一致性等回归用例。


## [1.1.0] - 2026-11-15

### 打包方式变更：去掉 `package.json`
- **原因**：pi 安装 git 来源时，只要目录里有 `package.json` 就会跑包管理器安装依赖
  （本项目没有任何运行时依赖）。在没装 Node.js 的 Windows 机器上会直接失败：
  `'npm' is not recognized…` → `Error: spawn npm ENOENT`，且 pi 会删掉 clone 出来的目录。
- **现在**：仓库不含 `package.json`，pi 按约定目录 `extensions/*.ts` 发现扩展，
  `pi install git:` 不再触发 npm —— **只需要 git**。
- 代价：没有 `version` 字段（升级不弹 changelog，看本文件）、不在 pi.dev 画廊；
  版本改用 **git tag** 表达（`@v1.1.0` 仍可固定）。
- 本地目录安装 / `pi -e <目录>` / 下载 ZIP 三种方式都不受影响。


## [1.0.3] - 2026-11-15

### 加了一道静态检查（防 1.0.2 那类事故）
- `tests/static-check.mjs`：扫出「某个名字由别的模块 export、本文件用了却没 import」。
  判据很窄（只认真正的导出名），几乎不会误报；`tests/run.sh` 第一步就跑。
  负向验证：手动删掉 `hitRateMuted` 的 import → 立刻报错并退出 1。
- 顺带清掉 `path-text.ts` 里没人用、且引用了未导入 `str()` 的 `displayPath()`（潜在崩溃点）。
- 导入语句里不再夹注释（会干扰按 `,` 解析的工具）。


## [1.0.2] - 2026-11-15

### 修复
- **状态栏在有缓存数据时崩溃**（`ReferenceError: hitRateMuted is not defined`）：
  1.0.1 修缓存着色时只改了调用处，忘了把 `hitRateMuted` 加进 import；
  旧测试没覆盖"有缓存命中率"这一分支，所以没被发现。
- 补了一条回归测试：用真实 usage 数据渲染状态栏，断言不抛错且 90% 命中显示为绿色
  （把 import 删掉该测试会立刻失败）。


## [1.0.1] - 2026-11-15

### 修复
- 状态栏与会话信息面板里**缓存命中率着色方向反了**：99.2% 命中显示成红色。
  命中率是"越高越好"，与上下文占用率（越高越糟）方向相反，之前重构时误用了同一个档位函数。


## [1.0.0] - 2026-11-15

首个公开版本。

### 界面
- 助手消息：悬挂缩进、去背景、思考块折叠预览（带耗时、尾部窗口，无打字机效果）
- 用户消息：黄色加粗 + 图标 + 左移一列；三级以上标题改写为 `▸`
- 工具面板：bash / read / write / edit / grep / find / ls / powershell / codemode 统一视觉，运行中扫光、完成定格尾部 3 行
- `!` 内联命令：绿色圆角框 + 耗时 + 尾窗
- 输入框：圆角边框、输入符号、月相转圈 + 呼吸文案
- 信息条：输入/输出 token、速度档呼吸图标、首字延迟、耗时
- 状态栏：模型/思考/缓存/费用/总 token + 上下文色条 + 会话名与目录
- 启动页：logo + 上下文文件 / 技能 / 扩展清单（异步扫描）

### 会话信息面板（`alt+i`）
- 带边框居中的 overlay，会话名 / 模型 / 思考强度可直接改
- 模型与思考用 pi 自己的 `SelectList` 做内联下拉，支持 fuzzy 过滤
- 支持鼠标：点行聚焦、点值展开下拉、`‹ ›` 快切、双击改名、滚轮滚动
- 显示 token、缓存命中率、费用、上下文占用、累计用时、目录、会话 id

### 其它
- 长回复生成结束后视口自动回到回复开头
- 全部改动只走 pi 官方 API 与显示层补丁，不写配置文件、不联网
- 78 个测试（pi 真实加载器 + 行为断言）
