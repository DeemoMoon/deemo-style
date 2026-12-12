# deemo-style

给 pi 用的一套界面样式扩展：只改显示层，不动会话内容、不联网、不写配置文件。
本词汇表固定这套代码里**自造概念**的叫法——issue 标题、设计稿、测试名、重构提案都用这里的词，别再造同义词。

## 渲染单元

**块（block）**：
一条消息或一次工具调用的完整渲染单元——标题、正文、底行。
_Avoid_: 卡片、单元、行

**块标题（block title）**：
块首行「图标 + 标题」的统一形状，由 `blockTitle()` 产出，别在各块里各拼一套。
_Avoid_: 表头、header

**尾窗（tail window）**：
只显示正文最后 N 行的滚动窗口（运行中 `tail -f` 的观感）。
_Avoid_: 滚动区、预览窗

**折叠预览（collapse preview）**：
显示头部 N 行 + 「还有 N 行」的折叠视图；`conclusionHead()` 与 `collapsePreviewLines()` 是它的两种取头口径。
_Avoid_: 摘要、截断

**连接符（connector）**：
块正文左侧的 `⎿` 对齐前缀；正文宽度由 `contentWidthOf()` 统一口径。
_Avoid_: 缩进（`UI_INDENT` 指整块缩进，不是这一列）、gutter（`GUTTER` 是更外层的对齐列）

## 动画与主题

**节拍（tick）**：
所有动画共用的统一重渲染节拍（`ANIMATION_TICK_MS`），不是每个动画各开一个定时器。
_Avoid_: 帧率、interval

**扫光（shimmer）**：
标题上的高光扫过效果；纯函数，输入是时间戳。
_Avoid_: 闪烁、高亮

**档位（level）**：
思考强度的分档（`off` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max`），以及它到边框色/文字的映射——边框上色，档位文字不上色。
_Avoid_: 等级；`thinkingLevel` 是外部字段名，不是本仓库概念

**功能开关（`FEATURES`）**：
整块功能的总闸：关掉即不注册、不渲染，而不是在渲染路径里逐帧判断。
_Avoid_: 画面开关、配置项、feature flag（指代**单个**开关时用「开关」）

## 补丁

**原型补丁（prototype patch）**：
对 pi 的私有类原型、或它持有的共享对象（主题、selectList）做的猴子补丁。
_Avoid_: hack、monkey patch、覆盖

**补丁槽位（patch slot）**：
补丁记账的最小单位——目标对象上的一个名字，配「原值 / 当前补丁值 / 所有权标志」三件套。
_Avoid_: 补丁项、entry

**所有权（ownership）**：
槽位当前值是否仍是我们写进去的那一个；移交给第三方后就是**失权**，此时 unpatch 必须放手，不能覆盖对方的写法。
_Avoid_: 标记、owner

**接管（takeover）**：
`/reload` 带来一批新闭包时，先完全恢复旧槽位、再装新闭包；不接管就会套成「新补丁 → 旧补丁 → pi 原方法」的链。
_Avoid_: 重打（重打只是「再打一次」，接管专指跨实例那一步）、覆盖

**可逆（reversible）**：
补丁能在会话结束/关功能时把自己还原干净；只防叠加而永不还原的写法不算可逆。
_Avoid_: 幂等（幂等指重复打是 no-op，与回不回滚是两件事）

## 数据口径

**上下文构成（context breakdown）**：
按来源（系统提示词 / 工具定义 / 项目上下文 / 技能 / 扩展 / 用户 / 助手 / 思考 / 工具调用 / 工具结果 / 图片）拆分上下文占用。
_Avoid_: 上下文分布、token 明细

**占用率（context percent）**：
上下文窗口已被填满的比例，**越高越糟**（<70 青 / <90 黄 / ≥90 红）。
**命中率（cache hit rate）**：
缓存命中比例，**越高越好**（只在 ≥90% 给青色高亮）。
_Avoid_: 别把两者都叫「百分比」；`levelOf` 属占用率，`hitRateText` 属命中率，两者不可混用

**技能三态（skill state）**：
`disabled` 未启用 / `enabled` 启用（只有名称+描述进了系统提示）/ `loaded` 完全加载（正文已注入当前会话）三态；合并规则由 `buildSkillStatuses()` 决定。
_Avoid_: 已加载/未加载（二态说法会把 `enabled` 整档漏掉）

**技能计数（skill counts）**：
状态栏第二行的 `Skill(已载/启用/总)`：`已载` = `loaded` 条数（数字取绿）/ `启用` = `loaded + enabled` 条数（**含已载**）/ `总` = 三态全部条数（含 `disabled`），恒有 已载 ≤ 启用 ≤ 总；由 `countSkillStates()` 从三态清单算出。清单未扫到时未知位写 `-`，真为零则整段隐藏。
_Avoid_: 把“总”写成“全部启用”（会与中间数混淆）；“已载”与“已加载”混用（本仓库统一叫「完全加载 / 已载」）

**上下文分类（7 类）**：
面板把上下文构成归并成 系统提示词 / 项目上下文 / 工具定义 / MCP 工具 / 技能提示词 / 对话消息 / 其他 七类，每类可细到段落/文件/工具/技能/消息类型；百分比一律相对上下文窗口。
_Avoid_: 10 类、12 类（那是 `context-breakdown.ts` 的细口径，不是面板的汇总口径）

**压缩预留（compaction reserve）**：
`compaction.reserveTokens`：为压缩摘要预留、**不计入已用**的空间；面板里单列，与已用、剩余分开，避免混进 7 类百分比。
_Avoid_: 把它算进上下文占用、叫成“缓冲区占用”

**收敛（reconcile）**：
刚切换模型时 `ctx.model` 可能慢一帧，用本地权威值收敛显示（`reconcileModel()`）；ctx 追上后本地值即作废。
_Avoid_: 同步、对齐（「对齐」在本仓库专指列宽对齐）

**会话统计口径（session stats）**：
轮次 / 活跃时长 / 墙钟时长 / 费用 / 缓存命中率的定义，状态栏与信息面板必须同口径；`turnCount`、`activeMs` 只累计带 timestamp 的轮次。
_Avoid_: 统计、指标

**有界 LRU（bounded LRU）**：
命中即挪队尾、超限只删最旧一条的缓存；与「满则全清」相对（后者在压力下会让缓存永不命中）。
_Avoid_: 缓存池、cache