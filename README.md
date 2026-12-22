# deemo-style

给 [pi](https://pi.dev) 用的一套界面样式扩展：重做助手/用户消息、工具面板、输入框、状态栏、启动页，另加五个面板（`alt+i` 会话信息 / `/context` 上下文占用 / `alt+r` 工具·技能·扩展·MCP / `alt+h` 历史问答 / `alt+c` 兼容性自检）。

仓库：<https://github.com/DeemoMoon/deemo-style>

以显示增强为主，不改写会话消息或模型请求，不发起额外网络请求。会话信息面板可按用户操作修改当前会话的名称、模型与思考档位。

## 要求

- 需要 pi **1.11.0 或更新版本**；**1.11.0** 是当前开发与验证基线。更新版本按能力探测启用或降级。`bash tests/run.sh` 默认使用本机安装的 pi。
- 终端需支持 24-bit 颜色；图标用 Nerd Font（不装也能用，只是图标会显示成方框）
- 鼠标点击只在 **fullscreen（alt-screen）模式**下有效

## 安装

```bash
# 1) 从 git 安装（推荐）
pi install git:github.com/DeemoMoon/deemo-style

#    固定到某个版本（tag 仍然可用）
pi install git:github.com/DeemoMoon/deemo-style@v1.4.0

# 2) 已经 clone 到本地
pi install /path/to/deemo-style     # 从任意目录指向包目录
pi install .                        # 已经在仓库里

# 3) 只想试一次、不写进设置（-e 加载完即忘）
pi -e /path/to/deemo-style
```

装完在 pi 里执行 `/reload`（或重启）。

### 本机开发：仓库是唯一真源

直接改 `~/.pi/agent/extensions/deemo-style/` 是不行的——那里是**部署产物**，没有版本控制，
下次同步就覆盖。开发和发布走仓库；同步时仓库的 `extensions/ui-style.ts` 映射为
`deemo-style/index.ts`，`extensions/ui-style.modules/` 映射为 `deemo-style/ui-style.modules/`：

```bash
bash tests/run.sh                    # 静态检查 + 类型检查(有 tsc 时) + 308 个用例
bash scripts/sync-to-live.sh         # dry-run：exit 0=一致 / 2=有差异
bash scripts/sync-to-live.sh --apply # 备份 → 覆盖 → 逐文件校验 → 写 deemo-style/.deployed-from-ui-style
# 然后在 pi 里 /reload
```

| 脚本 | 用途 |
|---|---|
| `tests/run.sh` | 静态检查 + 单测/行为测试（不写 `~/.pi/agent`） |
| `scripts/sync-to-live.sh` | 仓库 → `~/.pi/agent/extensions/deemo-style/`（默认 dry-run、先备份、同步后校验） |
| `scripts/check-drift.sh` | 仓库 ⇄ 部署目录一致性（不一致 exit 1） |
| `scripts/smoke.sh` | 全链路：测试 + 干净 agent 目录安装 + 真实加载 |
| `scripts/hooks/pre-commit` | 提交前跑测试（`git config core.hooksPath scripts/hooks`） |

### 本仓库没有 `package.json`（有意为之）

pi 安装 **git 来源**时的流程是：`git clone` → **如果目录里有 `package.json`** → 跑包管理器安装依赖
（npm / pnpm / bun）。本扩展没有任何运行时依赖，却会因为存在 `package.json` 而被要求先装好 npm；
在没装 Node.js 的 Windows 机器上就会直接失败：

```
'npm' is not recognized as an internal or external command
Error: spawn npm ENOENT
```

所以这里**故意不放 `package.json`**：pi 按约定目录 `extensions/*.ts` 发现扩展，`git clone` 之后不会触发
npm，只需要 `git` 就能安装。代价是没有 `version` 字段（升级时不弹 changelog，看本文件即可）、
也不在 pi.dev 画廊里。

### Windows / 没有 npm 的方法

上面第 1 条只需要 **git**。如果连 git 都不想装：

```powershell
# a. 页面上 Code → Download ZIP，解压后让 pi 指向目录（本地来源完全不会调包管理器）
pi install C:\Users\<你>\Downloads\deemo-style

# b. 或者手动放到扩展目录（把仓库 extensions/ui-style.ts 复制/改名为 index.ts）
#    <agent-dir>\extensions\deemo-style\index.ts
#    <agent-dir>\extensions\deemo-style\ui-style.modules\
```

几条实测过的注意点：

- **`-e` 只接受"文件 / 目录路径"**，`pi -e git:…`、`pi -e npm:…` 这种包来源不会被加载（会被当成不存在的路径而**静默跳过**，不报错）。
- **支持** `git:github.com/DeemoMoon/deemo-style`、`https://github.com/DeemoMoon/deemo-style`；
  **不支持** scp 形式 `git@github.com:DeemoMoon/deemo-style.git`（`parseGitUrl` 解析不出来，会被当成本地路径）。
  也就是说：`git clone` 用 SSH 没问题，但 `pi install` 要写成 `git:github.com/DeemoMoon/deemo-style`。
- 本地目录安装是**就地加载**（不复制文件），改完代码 `/reload` 即可生效。
- **只读 render（pi 1.6 起的硬约束）**：`Component.render()` 返回 `readonly string[]`，
  容器在子组件未变时会**复用同一个数组**（`renderChildLines` 用 `sameLines` 判断，
  `a === b` 走快路径）。所以：
  - 拿到别人的 `render()` 结果**一律当只读**，要改先 `[...lines]` 复制；
  - 自己的缓存命中时可以返回**同一个数组实例**（这正是 pi 想要的），但绝不原地改内容；
  - 内容一变就必须**换新数组**，否则 pi 认为"没变"，画面会冻住。
  本扩展的 `CachedView`（`tail.ts`）遵守这条约定；补丁点（用户消息 / 助手消息 /
  `!` 命令框）也有对应的回归测试。

⚠️ **不要和手工复制的副本同时存在**。如果你之前把 `ui-style.ts` 直接放进 `<agent-dir>/extensions/`（旧平铺布局），
请先删掉旧的 `ui-style.ts` 和 `ui-style.modules/`，只保留 `<agent-dir>/extensions/deemo-style/`，否则两个实例会互相摘补丁。

## 它做了什么

| 区域 | 效果 |
|---|---|
| 助手消息 | 悬挂缩进 + 去背景 + 思考块折叠预览（带耗时、统一 4 行内容窗口 + 统一提示） |
| 用户消息 | 黄色加粗 + 图标 + 整体左移一列；`###` 以上的标题改写成 `▸` |
| 搜索结果 | `web_search` 的 `⎿` 正文显示查询词和逐引擎状态（等待用沙流，跳过 `↷`，取消 `⊗`）；结束状态、交付条数和结果入口放在标题。点「查看结果」打开与子代理共用的只读弹窗；旧数据或弹窗不可用仍可展开文本 |
| 抓取结果 | `web_fetch` 的 `⎿` 正文按请求顺序显示逐 URL 状态（等待用沙流，另有当前引擎抓取中、缓存、完成、失败和取消 `⊗`）；标题分开统计交付、失败和预算省略页，点「查看结果」打开只读弹窗查看实际交付正文；展开补充最终地址、原因、截断和尝试记录；旧数据或弹窗不可用仍可展开文本 |
| 工具面板 | bash / read / write / edit / grep / find / ls / powershell / codemode / web 统一视觉：图标 + 工具名 + `⏱ 耗时` + `· N 行`；target 或 query/URL 与结果同属一个内容窗口，不进标题、不另画参数行；内置工具一色、注册工具另一色；运行中取尾 4 个 visual rows，完成态有隐藏时为顶部提示 + 3 个尾部 visual rows；展开显示全文（`write` 运行中显示完整的已知内容，web 保留段间空行）；`ls` 展开保留圆角框，路径与结果都在框内（大输出仍有上限）；标准工具显示时钟；`Codemode` 运行中显示 Pi 推送的子调用状态（运行中用 star_pulse 星脉冲，原位更新，折叠取尾 4 行，展开看全部），顶层无 partial 时显示星脉冲加「执行中」，完成后由最终结果接管 |
| `!` 命令 | `Bash` 图标 + 内置工具族色圆角框整块包裹（`!!` 用唯一灰）；同样有耗时；折叠 20 行，隐藏内容另加 1 行统一提示 |
| 技能横幅 | 标题 `图标 技能名 · N tok`（摘要色）；折叠优先显示技能 frontmatter 描述，正文最多 3 个 visual rows，有隐藏时为提示 + 3 行，缺失时回退正文前 3 行；展开保留同一个标题、显示技能全文（没有 `[skill]` 与重复的技能名） |
| 摘要 / 子代理 / diff | 压缩块标题用压缩色 `#6E4D7E`，分支摘要块 / 技能横幅标题用摘要色 `#AD6598`；单子代理标题与状态标记用注册工具色 / 状态三色、任务行用警告色；排队标题与排队进度行用 sand_flow 沙流，运行标题状态标记用 star_pulse 星脉冲、运行进度行用 `↺ ↻ ⟳ ⟲`；显示排队 / 阶段 / 当前与最近文件操作，底行显示 token、模型、思考档与缓存命中率；完成后显示结论或失败原因、候选提交（折叠短 SHA，展开完整）与 worktree（展开），只支持单代理；diff 的 `+` / `-` 行用成功 / 错误色 |
| 输入框 | 圆角边框（**边框色随思考等级**：off 终端默认 / minimal·low 青 / medium·high 黄 / xhigh·max 红（思考档位专用 `THINKING_BORDER_*`，不与状态三色共用）；bash 模式用 `bashMode`）+ `❯`/`⌘`/`»` 输入符号；输入框上方的工作中、摘要生成中、三种压缩状态与自动重试均为月相转圈 + 亮黄 ↔ 暗紫呼吸文案，重试保留次数/倒计时 |
| 信息条（输入框上方） | 输入 token、本轮输出完整计数（窄屏缩写）、按近 3 秒实时 `~tok/s` 变速的四列微波、首字延迟与耗时；工具等待时微波停、沙漏继续（最后一粒进入下半部时由暖橙切琥珀黄，全部回到上半部时切回）；任务结束显示整轮有可测流式时长的平均速度 |
| 状态栏（输入框下方） | 第一行左侧为模型(供应商) / 思考强度 / 缓存命中率，右侧为上下文百分比 + ▣ 色条；两侧分别贴左右边缘，中间留空，右侧色条最低保留 25 格（终端极窄时安全降级），左侧变长后右侧区域动态扩展；整条状态栏右侧再留 1 列，右缘落在**输入框右边框内侧**。第二行左侧为会话名 / git / 目录，右侧为技能计数，`Skill` 的 `S` 与第一行 `Ctx` 的 `C` 同列；窄屏对齐实际显示的上下文文案，放不下则隐藏技能计数。**费用与总 token 已移到会话信息面板（`alt+i`）**。**颜色只表达“离危险多远”**：上下文 <70 绿 / <90 橙 / ≥90 红（色条整条一色，不渐变）；缓存命中率只在 ≥90% 用成功绿高亮，其余中性；思考档位文字不上色。**第二行用 `Skill(已载/启用)` 报告技能**：已载 = 正文注入过当前分支（数字取绿）；启用 = 名称和描述进入当前系统提示、但未载。两组互斥，不扫描磁盘、不显示总数；启用未知写 `-`，两项都为零时隐藏。当前启用与已载技能的名单见 `alt+r` |
| 启动页 | logo + 上下文文件 / 技能 / 扩展清单；扩展包含手动放置和 `pi install` 安装的包入口，按 Pi 配置发现，异步填充 |
| 会话信息面板 | `alt+i` 打开：会话名、模型、思考强度可直接改；创建时间、累计用时、轮次/条目、Git 分支、目录、**Token（输入=prompt 含缓存 / 输出 / 总计=输入+输出）**、**缓存（命中/写入/命中率）**、**费用与来源拆分** |
| 上下文占用面板 | `/context` 打开：保留 16×9 彩色占用网格、右侧七类汇总、**压缩预留/剩余**和下方三列明细。分类来自发送前可见的 provider 请求快照（Pi 提示词 / AGENTS / 扩展、工具、技能、文件、对话、工具结果、其他），工具定义含 Responses 增量声明；各分类按 Magpie 字符口径粗估，收到实报输入后按比例校准，异常高出部分单列 `upstream`；未校准时明细标「粗估」。顶部另显示最近实报输入与 Pi 估算已用；无快照或无法解析时标「未核实」。 |
| 工具 / 技能 / 扩展 / MCP | `alt+r` 打开（按内容取 60–88 列内宽；类别标题靠左，子项按列定宽横排三列（工具名与次数间 1 空格，列间固定 2 空格），窄屏自动降列）：工具按当前分支统计**有结果记录的调用次数**（包括失败、压缩前记录和可核实的 Codemode 子调用）；MCP 按可核实来源的服务与工具分组，不重复列入普通工具；来源不明的按原名留在工具区。技能列出当前启用与当前分支已载的并集，其中已载的用绿，其余用默认色；子项相对类别标题再缩进两格。扩展只列由当前运行时的注册信息核实的项目，完整名单未知，不扫描磁盘凑数。 |
| 阅读辅助 | 长回复生成结束后，视口自动回到这条回复的开头（不再停在末尾） |
| 历史问答 | `alt+h` 或 `/history` 打开：只把「我的问题 + 回复正文」按轮排成一篇可滚动文章；每轮用整宽**粗线** `━`（胭脂红单色、上下各留一空行；水平居中，垂直在「终端顶部 ~ 输入框上边框」之间居中）分隔：左组 `第 3 轮 · 共 12 轮 · 今天 14:05`、右组 `12.3s · ↑1.2k ↓350 tok · 2 次工具调用`（压缩摘要用虚线）；问题照搬用户消息样式（`U+E370` 图标 + 黄色加粗）、回复带 `U+E22C` 主色图标并悬挂缩进；思考与工具调用次数并入分区线右侧（不另占行），工具输出/思考正文不进视图；压缩摘要单独成条并保持 5 行折叠正文；轮数超 60 时先只渲染最近 60 轮，`a` 在全部/最近 60 轮之间切换 |
| `/` 命令菜单 | 内置命令的**描述文字**换中文（命令名、参数提示、执行后的界面仍是英文）；输入命令名时按映射表替换，参数补全透传 |
| 兼容性自检 | `alt+c` 打开：逐条列出扩展依赖的 pi 内部零件、能力接缝和按 feature 的安装计划；状态区分可用、降级、阻塞与关闭，升级 pi 后一眼看出哪块增强会退回原生行为 |

## 键位

| 键 | 作用 |
|---|---|
| `alt+i` | 打开/关闭会话信息面板 |
| `/context` | 打开/关闭上下文占用面板（命令） |
| `alt+r` | 打开工具 / 技能 / 扩展 / MCP 面板 |
| `alt+h` / `/history` | 打开/关闭历史问答视图（`n`/`p` 跳上/下一轮，`a` 切全部/最近 60 轮，`g`/`G` 首尾）；相对文件链接按会话工作目录解析，链接目标显示遵循 `markdown.showLinkUrls` |
| `alt+c` | 打开/关闭兼容性自检面板（滚动：`↑↓` `PgUp`/`PgDn` `g`/`G`，`Esc` 关闭） |
| 面板内 `Tab` / `↑↓` | 切换焦点行（会话名 / 模型 / 思考强度） |
| 面板内 `Enter` | 会话名 → 改名；模型/思考 → 打开下拉列表 |
| 面板内 `←→` | 快速切换模型 / 思考档位 |
| 面板内 `r` | 重新取一次数据快照 |
| 面板内 `Esc` | 关闭（下拉打开时先收起下拉） |
| 面板内鼠标 | 点行聚焦、点模型/思考的值展开下拉、点 `‹ ›` 快切、双击会话名改名、滚轮滚动 |

面板里的修改通过 Pi 的 setter（`setModel` / `setThinkingLevel` / `setSessionName`）应用到当前会话。Pi 会按其规则在会话记录中保存变更，不会因此改写 `settings.json` 里的全局默认值。

### 安装形态（重要）

只保留一种加载路径：把入口部署为 `~/.pi/agent/extensions/deemo-style/index.ts`，模块放在 `~/.pi/agent/extensions/deemo-style/ui-style.modules/`（vendored），**不要同时 `pi install` 这个包**。两份实例会造成：

- `keyHint` 各读各的 keybindings（重复实例会让消息块使用不同的键位上下文，正常单实例部署不会发生）；
- 同名扩展重复加载，行为不确定。

消息块（技能横幅/摘要）没有 `ToolRenderContext`，只能直接用包里的 `keyHint`；vendored 部署是它与 pi 同实例的前提。

## 开关

功能开关在 `extensions/ui-style.modules/theme.ts` 顶部的 `FEATURES`（各模块直接 import，没有聚合层），把某项改成 `false` 再 `/reload` 即可整块停用：

```ts
export const FEATURES = {
  assistantStyle: true,
  userMessage: true,
  themePalette: true,
  headingRewrite: true,
  roundedEditor: true,
  infoBar: true,
  statusline: true,
  statuslineSkills: true,
  startupHeader: true,
  skillBanner: true,
  bashExecBox: true,
  toolPanels: true,
  subagentPanel: true,
  summaryBlocks: true,
  jumpToReplyStart: true,
  shimmerTitle: true,
  contextPanel: true,
  resourcesPanel: true,
  sessionInfoPanel: true,
  historyPanel: true,
  commandLabels: true,
  compatCheck: true,
} as const;
```

## 已知限制

- 扩展会给 pi 的 `AssistantMessageComponent` / `UserMessageComponent` / `SkillInvocationMessageComponent` /
  `BashExecutionComponent` / 两个摘要块 / `Loader` / `CustomEditor` 打原型补丁。pi 大版本升级后如果内部结构变了，
  能力计划会**按 feature 跳过不可安装的增强，并保留 pi 原生行为**；运行时补丁异常也会尽力清理半套槽位，
  不炸 TUI。升级后先按 `alt+c` 看「兼容性自检」，`~` 表示降级，`✘` 表示阻塞，`—` 表示开关关闭。
- 鼠标在 tmux / zellij 下不上报"纯移动"，但点击和滚轮正常。
- 本扩展默认折叠思考块；pi 设置里的 `hideThinkingBlock: false` 在扩展启用期间会被默认折叠覆盖，
  按一次 `Ctrl+T` 之后以用户选择为准。

## 发布（给自己看）

```bash
cd deemo-style
git push                                     # remote: git@github.com:DeemoMoon/deemo-style.git（默认分支 master）
git tag v<版本> && git push origin v<版本>    # 之后可用 git:…@v<版本> 固定版本
```

没有 `package.json` 就没有 `version` 字段，所以版本靠 **git tag** 表达，更新说明写在本文件与 `CHANGELOG.md`。
**CHANGELOG 顶部的版本号要和最新 tag 对齐**：发版时把 `## [未发布]` 改成 `## [<版本>] - 日期` 并打
同名 tag `v<版本>`（标题里**不带** `v`，与历史条目一致，例如 `## [1.4.0] - 2026-12-12` ↔ tag `v1.4.0`）。

改完代码后：

```bash
bash scripts/smoke.sh          # 测试 + 静态检查 + 干净环境安装 + 真实加载
# 更新 CHANGELOG.md，然后提交；版本用 git tag 表达（本仓库没有 package.json）
git commit -am "feat: ..." && git push
git tag v<版本> && git push origin v<版本>
```

## 目录结构

```
extensions/ui-style.ts                入口
extensions/ui-style.modules/
  ansi.ts           ANSI / 控制字符清洗（stripAnsi / cleanText / hasVisibleText / stripBom）
  theme.ts          FEATURES 开关 / 对齐 / 配色 / 图标 / 连接符 / 颜色基元
  theme-palette.ts  统一色板注入（apply/restore；独立 FEATURES.themePalette 开关接线）
  motion.ts         动画层：节拍 / 缓存粒度 / 观感参数 + 标题扫光
  block-clock.ts    块时钟（计时状态 + 耗时/标题展示口径）
  text.ts           数字/时长格式化、上下文缓存、工具输出、宽度与 LRU 工具
  text-preview.ts   取尾（字符·字节·行·SGR 对齐） / 换行归一 / 行数
  connector-text.ts ⎿ 连接符拼行（换行/截断）
  content-version.ts 内容版本号（缓存键用，有界 LRU + 内容哈希）
  content-window.ts 统一块内容窗口（运行尾 4 / 完成提示 + 3 / 展开全文）
  tail.ts           按宽度缓存（CachedView / WidthKeyCache）
  path-text.ts      路径显示（home 缩写、从左侧截断）
  block-header.ts   共享块标题视图（身份 + 时钟 + 正文行数；target 不重复进标题）
  tool-target.ts    工具 target 取数与内容首部格式化（路径 / 命令首行 / pattern / 未知工具首参数）
  prototype-patch.ts 补丁槽位接缝（原型/共享对象字段 + 主题 token）
  compaction-state.ts 压缩原因（manual/threshold/overflow）与文案
  pi-shapes.ts      pi 外部契约的形状镜像（usage / 工具渲染上下文 / keyHint）
  （无 barrel：共享层 18 个模块由消费者直接 import）
  levels.ts         思考档位（顺序 / 模型能力过滤）
  context-bar.ts    上下文色条 + 档位阈值
  session-stats.ts  会话统计口径（token / 费用 / 缓存 / 用时）
  skill-status.ts  分支已载与系统提示启用的共享技能口径 + 状态栏计数
  context-panel.ts   上下文占用面板（`/context` 命令）+ 注册
  context-panel-view.ts 上下文面板纯逻辑（七类/可选 upstream、格子分配、明细）
  context-contract.ts   /context 七类与 upstream 的唯一分类契约（key/顺序/标签/颜色）
  context-capture.ts    /context 捕获状态机（请求/原始 usage/消息/失败重置）
  context-snapshot.ts 发送前请求快照解析、字符估算与实报校准
  resources-panel.ts 工具/技能/扩展/MCP 面板（`alt+r`）+ 注册
  resources-evidence.ts 资源面板宿主证据 adapter（工具/扩展/MCP/分支/系统提示）
  resources-panel-view.ts 资源面板纯逻辑（分支调用 / 技能分组 / 窄屏排版）
  panel-views.ts    工具块正文视图（⎿ 窗口、ls 圆角框）与标题/正文组合
  panel-kit.ts      普通工具块生命周期（调用区/结果区、计时、正文与空态）
  panels.ts         本地与 web 工具的取数、配置和渲染器注册
  edit-preview.ts   edit 工具的执行中 diff 预览（与 pi edit 语义对齐）
  render-stats.ts   助手消息的渲染行数统计（reading.ts 跳回开头时读）
  thinking-preview.ts 思考块：计时 / 折叠预览 / 标题
  assistant.ts      助手消息（原型补丁）
  user-message.ts   用户消息（原型补丁 + markdown 变换）
  skill-banner.ts   技能横幅（原型补丁）
  bash-exec.ts      `!` 命令框（原型补丁）
  summary-blocks.ts 压缩 / 分支摘要块（原型补丁 + 压缩中指示）
  subagent-data.ts  单子代理数据层（纯函数，可单测）
  subagent-block.ts 单子代理行拼装（任务 / 正文窗口 / 底行）
  subagent-panel.ts 单子代理面板外壳 / 渲染器注册
  result-overlay.ts         共享只读结果弹窗
  subagent-result-overlay.ts 单子代理结论 / 原因弹窗适配
  codemode-display.ts       Codemode 子调用进度适配
  status-display.ts         结构化工具块的共享状态行、标题摘要与结果入口
  web-search-display.ts     搜索状态与最终交付结果适配
  web-fetch-display.ts      抓取逐 URL 状态与最终交付结果适配
  editor.ts         输入框 + 工作中动画
  tps-estimator.ts  输出估算（多语字符基线 + 按模型校准）、近窗测速、整轮平均与首字延迟
  infobar.ts        输入框上方信息条
  statusline.ts     输入框下方状态栏
  git-status-poller.ts 状态栏 git 状态轮询（缓存 / TTL / 失败退避 / 旧 cwd 与 dispose）
  resource-scan.ts  启动资源扫描（提示词文件 / 技能 / 扩展）
  resource-patterns.ts 资源匹配纯逻辑（settings 规则 / pathKey / 平台判断）
  resource-cache.ts 按 cwd 缓存启动资源，供启动页和状态栏使用
  startup-view.ts   启动页渲染（logo + 清单）
  startup.ts        启动页生命周期
  overlay.ts        overlay 基建（浮层外框 / 滚动 / 导航键）
  panel-chrome.ts   浮窗共享 chrome（外框 / 滚动 / 宽度 / 正文前缀几何）
  compat-check.ts   兼容性自检（alt+c）：探测私有零件、能力接缝与 feature 安装计划
  pi-host.ts        pi 私有运行时接缝（原型 / 私有字段 / Theme token / 布局树 / 能力计划）
  info-panel.ts     会话信息面板（alt+i，组件与交互）
  info-panel-view.ts 信息面板的数据与纯渲染层（纯函数 / panel 自有统计 collector）
  info-panel-dropdown.ts 下拉的纯逻辑（选项生成 / 过滤 / 可见行数）
  info-panel-mouse.ts    鼠标命中分类（坐标换算 → 动作，纯函数）
  reading.ts        长回复结束后跳回开头
  markdown-theme.ts 主题取色 + Markdown 主题拼装（弹窗正文共用的渲染适配）
  history-view.ts   历史问答视图：条目 → 轮（纯逻辑，可单测）
  history-panel.ts  历史问答视图面板（alt+h / /history）
  command-labels.ts `/` 命令菜单的中文描述（官方补全器扩展点）
  lifecycle.ts      原型补丁的 session 生命周期
  extension.ts      默认导出：按 FEATURES 注册一切
```

仓库根目录还有：

```
tests/                         308 个用例（pure 159 + behavior 149）+ static-check.mjs + run.sh
scripts/
  lib/pi-package.sh            找 pi 包目录与依赖目录（run.sh 与 smoke.sh 共用）
  smoke.sh                     测试 + 干净 agent 目录安装 + 真实加载
  sync-to-live.sh              仓库 → ~/.pi/agent/extensions/deemo-style/（默认 dry-run）
  check-drift.sh               仓库 ⇄ 部署目录一致性
  hooks/pre-commit             提交前跑 tests/run.sh
docs/
  adr/                         架构决策记录（补丁槽位接缝 / 无 barrel / 模型切换状态 / 浮窗布局）
  agents/                      给 agent 的仓库约定（issue tracker / triage 标签 / 域文档）
.scratch/                       工单与 spec（本地 markdown tracker，见 docs/agents/issue-tracker.md）
GLOSSARY.md                    这套代码里自造概念的固定叫法
CHANGELOG.md                   更新说明（版本靠 git tag 表达）
```

## 测试

```bash
bash tests/run.sh
```

测试用 pi 自带的 jiti 加载器真实加载扩展，并断言具体行为（面板行宽、补丁所有权、下拉交互、鼠标命中、超长行封顶等）。`static-check.mjs` 同时检查缺失/未使用的 import、循环依赖、文档一致性与颜色字面量唯一出处。

## 许可证

MIT
