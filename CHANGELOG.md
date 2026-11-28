# Changelog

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
- `web_search` / `web_fetch` 共用 `webToolPanel`：图标 + 着色标题 + 时钟 + `· N 行`
  + 第二行 `⎿ 参数`（query / URL）+ 4 行结果窗口 + 展开全量预览。
- `PanelHeaderSpec` 新增 `labelWhen: { running, done }`：标题随状态变
  （「搜索中」→「搜索结果」、「抓取中」→「抓取结果」）。历史回放（`startedAt`
  缺失）一律按已完成显示，不会闪一下"XX中"；其它面板没有 `labelWhen`，行为不变。
- 窗口内容：运行中取尾部（滚动），完成后取头部（搜索结果按相关性排序、抓取的
  正文从头读起，头部才有用）；高度恒定 4 行。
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
- 第二行 `⎿ 查询词`：query 可能带 `site:`/`lang:`/`after:` 而很长，塞标题会把耗时
  挤出屏幕；单独一行也与单 agent 块的「标题 → ⎿ 任务」结构一致。
- 正文是 **4 行窗口**（`SEARCH_WINDOW_LINES`）：完成后取头部（结果是按相关性排序的
  清单，头部才有用），运行中取尾部（滚动感与其它工具面板一致）；高度恒定，
  transcript 不抖。窗口行用等宽续行前缀，不再叠第二个 `⎿`。
- 展开（点击 / ctrl+o）走和其它工具一样的 `⎿` 全量预览；空结果显示 `(无结果)`，
  失败显示错误文本。
- 新增 `ICON_WEB`（`theme.ts`）；`SEARCH_WINDOW_LINES = 4`（`panels.ts`）。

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
  - 标题：`\uF4BE 名称 · ⏱ 耗时 · ✓`（状态标记沿用块标题那套颜色）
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
  老块显示新一次的耗时（与"历史显示 `--`，绝不编造"矛盾）。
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

### 压缩文案按触发原因区分（手动 / 阈值自动 / 溢出恢复）
pi 的三条压缩路径共用同一套渲染与事件，只是 `reason` 不同。现在文案跟着走：

| reason | 进行中 | 完成 |
|---|---|---|
| `manual` | `压缩上下文中` | `压缩完成` |
| `threshold`（阈值触发） | `自动压缩中` | `自动压缩完成` |
| `overflow`（溢出恢复） | `溢出恢复中` | `溢出恢复完成` |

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
- **压缩块标题始终带时钟**：测到就显示真实耗时，历史回放显示 `--`（pi 的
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
把 pi 自带 subagent 扩展的「✓✗⏳ + ─── Step ───」默认渲染收进本扩展的统一视觉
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
