# deemo-style

给 [pi](https://pi.dev) 用的一套界面样式扩展：重做助手/用户消息、工具面板、输入框、状态栏、启动页，另加五个面板（`alt+i` 会话信息 / `/context` 上下文占用 / `alt+r` 工具·技能·扩展·MCP / `alt+h` 历史问答 / `alt+c` 兼容性自检）。

仓库：<https://github.com/DeemoMoon/deemo-style>

以显示增强为主，不改写会话消息或模型请求，不发起额外网络请求。会话信息面板可按用户操作修改当前会话的名称、模型与思考档位。

## 要求

- 需要 pi **1.12.0**（当前最新版即唯一支持基线；只支持最新版 Pi，不再维护旧版本）。更新版本按能力探测启用或降级。`bash tests/run.sh` 默认使用本机安装的 pi。
- 终端需支持 24-bit 颜色；图标用 Nerd Font（不装也能用，只是图标会显示成方框）
- 鼠标点击只在 **fullscreen（alt-screen）模式**下有效，终端需将鼠标事件发给 Pi。模型、思考、文件三个选择弹窗互斥，点框外或再点同一入口关闭。模型/思考弹窗以底边贴入口随终端动态夹取，文件弹窗居中动态宽高，只读浮窗与结果弹窗也随终端实时缩放并受可用区域约束；调整终端尺寸无需关闭重开，极窄/极矮时不输出超宽行、至少保留可操作行并隐藏放不下的按钮/入口。结果弹窗打开时经 `onTerminalInput` 拦截框外左键与滚轮，并让下层输入框、信息条和状态栏的鼠标入口只认领不动作，避免点击穿透。
- Windows 的文件选择器按盘符浏览，跨盘或跨 UNC 共享插入绝对路径；Linux、macOS 从 `/` 浏览。文件名按 Unicode 等价形式匹配，插入保留原拼写。含控制字符的路径只转义显示，不自动插入。
- `edit` 的执行中 diff 预览只读，按 Pi 当前规则选择路径：`path-text.ts` 解析 `~`、`file://` 与 Windows Git Bash / WSL / Cygwin 盘符写法；原名优先，再尝试 NFD / 空格 / 引号等受支持的替代拼法，目录或断链不转去编辑另一份文件。历史文件链接同样按 Pi 路径规则解析。
- 快捷键需由终端转发（macOS 可将 Option 配置为 Alt/Meta，或直接点曲别针）。剪贴板使用 Pi 的复制能力，受系统剪贴板工具、远程终端及 OSC 52 设置影响。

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

### 本机开发：settings 直接加载仓库源码（推荐）

本地开发**不用把文件复制到 `~/.pi/agent/extensions/`**。在 `~/.pi/agent/settings.json`
顶层的 `extensions` 数组里加上仓库入口文件的绝对路径（保留数组里已有的其它条目）：

```json
{
  "extensions": [
    "/绝对路径/deemo-style/extensions/ui-style.ts"
  ]
}
```

改完代码跑测试后在 Pi 里执行 `/reload` 即可（Pi 用 `moduleCache: false` 的 jiti 加载扩展，
`reload` 时也会清空扩展缓存），不用同步复制文件。

**不要同时保留另一份加载来源**：如果 `~/.pi/agent/extensions/deemo-style/` 里还有复制部署的目录，
或已经用 `pi install` 安装过本包，先卸载/移走那一处再启用 settings 直挂。Pi 不会因为 settings
里写了仓库路径就跳过 `~/.pi/agent/extensions/` 的自动发现；两份会同时执行，快捷键和原型补丁叠两次。
也不要靠 `extensions` 里的 `!` / `-` 排除项去压住旧目录：Pi 运行时虽会跳过旧目录，本扩展启动页的
本地扫描仍会把它列出来。

```bash
bash tests/run.sh                    # 静态检查 + 类型检查(有 tsc 时) + 全量用例
# 然后在 pi 里 /reload
```

如果确实要把仓库**复制**进用户目录独立部署（不直挂源码），才使用同步脚本；复制模式下同样不要
再用 settings 直挂或 `pi install`：

```bash
bash scripts/sync-to-live.sh         # dry-run：exit 0=一致 / 2=有差异
bash scripts/sync-to-live.sh --apply # 备份 → 覆盖到 ~/.pi/agent/extensions/deemo-style/ → 校验
bash scripts/check-drift.sh          # 检查仓库与上述复制部署目录是否一致（exit 0/1）
```

| 脚本 | 用途 |
|---|---|
| `tests/run.sh` | 静态检查 + 单测/行为测试（不写 `~/.pi/agent`） |
| `scripts/sync-to-live.sh` | （可选复制模式）仓库 → `~/.pi/agent/extensions/deemo-style/`（默认 dry-run、先备份、同步后校验） |
| `scripts/check-drift.sh` | （可选复制模式）仓库与复制部署目录一致性检查（复用 `sync-to-live.sh --dry-run`，一致 exit 0、不一致 exit 1） |
| `scripts/smoke.sh` | 全链路：测试 + 干净 agent 目录安装 + 真实加载（已单独跑过测试可加 `UI_STYLE_SKIP_TESTS=1`） |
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
- **只读 render（Pi 的硬约束）**：`Component.render()` 返回 `readonly string[]`，
  容器在子组件未变时会**复用同一个数组**（`renderChildLines` 用 `sameLines` 判断，
  `a === b` 走快路径）。所以：
  - 拿到别人的 `render()` 结果**一律当只读**，要改先 `[...lines]` 复制；
  - 自己的缓存命中时可以返回**同一个数组实例**（这正是 pi 想要的），但绝不原地改内容；
  - 内容一变就必须**换新数组**，否则 pi 认为"没变"，画面会冻住。
  本扩展的 `CachedView`（`tail.ts`）遵守这条约定；补丁点（用户消息 / 助手消息 /
  `!` 命令框）也有对应的回归测试。

⚠️ **只保留一种加载方式**（settings 直挂、`pi install`、复制部署三选一）。如果你之前把 `ui-style.ts` 直接放进 `<agent-dir>/extensions/`（旧平铺布局），请先删掉旧的 `ui-style.ts` 和 `ui-style.modules/`：用 settings 直挂就**不要**再保留 `<agent-dir>/extensions/deemo-style/`，只有选复制部署时才保留那个目录，否则两份实例会互相摘补丁。

## 它做了什么

| 区域 | 效果 |
|---|---|
| 助手消息 | 悬挂缩进 + 去背景 + 思考块折叠预览（带耗时、统一 4 行内容窗口 + 统一提示；运行尾窗只从尾部按需取行，思考正文快照按 150ms 节拍缓存、不被标题扫光带动重绘） |
| 用户消息 | 黄色加粗 + 图标 + 整体左移一列；`###` 以上的标题改写成 `▸` |
| 搜索结果 | `web_search` 的 `⎿` 正文显示查询词和逐引擎状态（运行与等待子项用注册工具蓝的螺旋彗星，跳过 `↷`，取消 `⊗`）；结束状态、交付条数和结果入口放在标题。点「查看结果」打开与子代理共用的只读弹窗；旧数据或弹窗不可用仍可展开文本 |
| 抓取结果 | `web_fetch` 的 `⎿` 正文按请求顺序显示逐 URL 状态（运行与等待子项用注册工具蓝的螺旋彗星，另有当前引擎抓取中、缓存、完成、失败和取消 `⊗`）；标题分开统计交付、失败和预算省略页，点「查看结果」打开只读弹窗查看实际交付正文；展开补充最终地址、原因、截断和尝试记录；旧数据或弹窗不可用仍可展开文本 |
| 工具面板 | bash / read / write / edit / grep / find / ls / powershell / codemode / web 统一视觉：图标 + 工具名 + `⏱ 耗时` + `· N 行`；target 或 query/URL 与结果同属一个内容窗口，不进标题、不另画参数行；内置工具一色、注册工具另一色；运行中取尾 4 个 visual rows，完成态有隐藏时为顶部提示 + 3 个尾部 visual rows；展开显示全文（`write` 运行中显示完整的已知内容，web 保留段间空行）；`ls` 展开保留圆角框，路径与结果都在框内（大输出仍有上限）；标准工具显示时钟；`Codemode` 运行中显示 Pi 推送的子调用状态（运行中用警告色螺旋彗星，与静态标记同为两列槽位对齐，原位更新，折叠取尾 4 行，展开看全部），顶层无 partial 时显示螺旋彗星加「执行中」，完成后由最终结果接管 |
| `!` 命令 | `Bash` 图标 + 内置工具族色圆角框整块包裹（`!!` 用唯一灰）；同样有耗时；折叠 20 行，隐藏内容另加 1 行统一提示 |
| 技能横幅 | 标题 `图标 技能名 · N tok`（摘要色）；折叠优先显示技能 frontmatter 描述，正文最多 3 个 visual rows，有隐藏时为提示 + 3 行，缺失时回退正文前 3 行；展开保留同一个标题、显示技能全文（没有 `[skill]` 与重复的技能名） |
| 摘要 / 子代理 / diff | 压缩块标题用压缩色 `#6E4D7E`，分支摘要块 / 技能横幅标题用摘要色 `#AD6598`；单子代理标题从左端块缩进起排（与工具 / 思考块同族），状态标记用注册工具色 / 状态三色、任务用暗黄（默认 2 行预览、超出有隐藏提示；有 task 时任务行占用首行 `⎿`，无 task 时正文 / 候选 / 结论首个内容行带 `⎿`，整块仅一个首行连接符）；排队标题右侧标记（暗注册蓝）、排队进度行（注册蓝）与运行标题状态标记（随标题整行扫光）统一用两列螺旋彗星，运行进度行用 `↺ ↻ ⟳ ⟲`；显示排队 / 阶段 / 当前与最近文件操作（路径 home 缩写、窄宽保末尾），底行显示 token、模型、思考档与缓存命中率（窄屏优先保住 token 与命中率）；完成后显示结论或失败原因（默认头部 4 行）、候选提交（折叠短 SHA，展开完整）与 worktree（展开）；标题「查看结果」开只读弹窗，点其它位置就地展开完整任务与结论，只支持单代理；diff 的 `+` / `-` 行用成功 / 错误色 |
| 输入框 | 圆角边框（**边框色随思考等级**：off 终端默认 / minimal·low 青 / medium·high 黄 / xhigh·max 红（思考档位专用 `THINKING_BORDER_*`，不与状态三色共用）；bash 模式用 `bashMode`）+ `❯`/`⌘`/`»` 输入符号；输入框上方的工作中、摘要生成中、三种压缩状态与自动重试均为月相转圈 + 亮黄 ↔ 暗紫呼吸文案，重试保留次数/倒计时。**正文内鼠标左键划选**：松手自动复制选中的纯逻辑文本（不含框线与提示符、软折行不乱插换行），选区反显高亮保留；可紧接按 `Backspace`/`Delete` 删除、打字或括号粘贴替换，`Esc`/方向键/单击别处取消选区。选区删除/替换/括号粘贴合并为**单步原生撤销**且不发删除中间态 `onChange`；外部 `setText()` 清空旧选区；仅真实登记在 Pi `pastes` 中的长粘贴占位符按原子片段处理（点击吸附边界、复制/替换展开真实内容，手写同形标记保持字面），空括号粘贴不改选区 |
| 信息条（输入框上方） | 行首带 `` 曲别针按钮（点击打开文件选择弹窗，不额外占行；热区与实际前缀同宽，极窄放不下时安全隐藏）；其余为输入 token、本轮输出完整计数（窄屏缩写）、按近 3 秒实时 `~tok/s` 变速的四列微波、首字延迟与耗时；工具等待时微波停、沙漏继续（最后一粒进入下半部时由暖橙切琥珀黄，全部回到上半部时切回），空闲回到暖橙色的 `⠙⠋` 上半部堆沙图标（占两列，数字不上色）；任务结束显示整轮有可测流式时长的平均速度 |
| 状态栏（输入框下方） | 第一行左侧为**可点击的模型名(供应商)**（点模型名在紧上方弹出带**搜索框**的模型选择列表：与 `alt+i` 共用模型来源与去重，打字过滤（支持多关键词）、滚轮/方向键移高亮、`Enter` 或单击切换；生成中或切换在途时提示并拒绝新开，同入口仍可关闭；再点模型名、点 `[关闭]` 或按 Esc 关闭） / **可点击的思考强度**（点思考文字在其正上方弹出支持档位列表：档位委托 `@earendil-works/pi-ai/models` 公开实现，当前档位 `●` 标绿、滚轮移高亮、单击即切 `setThinkingLevel`；生成中/切换在途同样拒绝新开；再点思考文字或 Esc 关闭） / 缓存命中率，右侧为上下文百分比 + ▣ 色条；两侧分别贴左右边缘，中间留空，右侧色条最低保留 25 格（终端极窄时安全降级），左侧变长后右侧区域动态扩展；整条状态栏右侧再留 1 列，右缘落在**输入框右边框内侧**。模型名/思考文字/会话名的点击热区只覆盖截断后可见前缀，不覆盖省略号或截断外区域。第二行左侧为**可点击原地改名的会话名**（点会话名直接进入行内编辑：打字/退格/方向键修改，`Enter` 保存，`Esc`/`Ctrl+C` 取消，清空提交恢复默认「未命名会话」；草稿状态机与 `alt+i` 共用 `session-name.ts`，支持增强键盘协议 CSI-u 与括号粘贴）/ git / 目录，右侧为技能计数，`Skill` 的 `S` 与第一行 `Ctx` 的 `C` 同列；窄屏对齐实际显示的上下文文案，放不下则隐藏技能计数。**费用与总 token 已移到会话信息面板（`alt+i`）**。**颜色只表达“离危险多远”**：上下文 <70 绿 / <90 橙 / ≥90 红（色条整条一色，不渐变）；缓存命中率只在 ≥90% 用成功绿高亮，其余中性；思考档位文字不上色。**第二行用 `Skill(已载/启用)` 报告技能**：已载 = 正文注入过当前分支（数字取绿）；启用 = 名称和描述进入当前系统提示、但未载。两组互斥，不扫描磁盘、不显示总数；启用未知写 `-`，两项都为零时隐藏。当前启用与已载技能的名单见 `alt+r` |
| 启动页 | logo + 上下文文件 / 技能 / 扩展清单；扩展包含手动放置和 `pi install` 安装的包入口，按 Pi 配置发现，异步填充 |
| 会话信息面板 | `alt+i` 打开：会话名、模型、思考强度可直接改（会话名草稿与状态栏共用 `session-name.ts`，模型清单与切换锁共用 `model-selection.ts`；生成中或切换在途时拒绝切换；编辑、过滤与下拉支持增强键盘协议 CSI-u、括号粘贴与鼠标）；创建时间、累计用时、轮次/条目、Git 分支、目录、**Token（输入=prompt 含缓存 / 输出 / 总计=输入+输出）**、**缓存（命中/写入/命中率）**、**费用与来源拆分** |
| 上下文占用面板 | `/context` 打开：保留 16×9 彩色占用网格、右侧七类汇总、**压缩预留/剩余**和下方三列明细。分类来自发送前可见的 provider 请求快照（Pi 提示词 / AGENTS / 扩展、工具、技能、文件、对话、工具结果、其他），工具定义含 Responses 增量声明；各分类按 Magpie 字符口径粗估，收到实报输入后按比例校准，异常高出部分单列 `upstream`；未校准时明细标「粗估」。顶部另显示最近实报输入与 Pi 估算已用；无快照或无法解析时标「未核实」。内宽默认/上限 90 列并随终端可用宽度收缩；窄屏上下堆叠、网格缩列距仍完整 16×9、汇总优先保住数字、明细三列降为两列/一列，缩放重排同一份快照不重新请求上下文。 |
| 工具 / 技能 / 扩展 / MCP | `alt+r` 打开（按内容取 60–88 列内宽；类别标题靠左，子项按列定宽横排三列（工具名与次数间 1 空格，列间固定 2 空格），窄屏自动降列）：工具按当前分支统计**有结果记录的调用次数**（包括失败、压缩前记录和可核实的 Codemode 子调用）；MCP 按可核实来源的服务与工具分组，不重复列入普通工具；来源不明的按原名留在工具区。技能列出当前启用与当前分支已载的并集，其中已载的用绿，其余用默认色；子项相对类别标题再缩进两格。扩展只列由当前运行时的注册信息核实的项目，完整名单未知，不扫描磁盘凑数。 |
| 阅读辅助 | 长回复生成结束后，视口自动回到这条回复的开头（不再停在末尾） |
| 历史问答 | `alt+h` 或 `/history` 打开：只把「我的问题 + 回复正文」按轮排成一篇可滚动文章；每轮用整宽**粗线** `━`（胭脂红单色、上下各留一空行；水平居中，垂直在「终端顶部 ~ 输入框上边框」之间居中）分隔：左组 `第 3 轮 · 共 12 轮 · 今天 14:05`、右组 `12.3s · ↑1.2k ↓350 tok · 2 次工具调用`（压缩摘要用虚线）；任何 user 之前的孤立助手保留为「未配对的助手消息」（虚线分隔，保留正文/时间/用量，不占轮号/锚点，不计入轮数也不占最近 60 轮名额）；问题照搬用户消息样式（`U+E370` 图标 + 黄色加粗）、回复带 `U+E22C` 主色图标并悬挂缩进；思考与工具调用次数并入分区线右侧（不另占行），工具输出/思考正文不进视图；压缩摘要单独成条并保持 5 行折叠正文；轮数超 60 时先只渲染最近 60 轮，`a` 在全部/最近 60 轮之间切换；**弹窗内左键划选**出现选区高亮，拖出上/下沿自动滚动，松手自动复制选中片段（不含边框与底层正文） |
| `/` 命令菜单 | 内置命令的**描述文字**换中文（命令名、参数提示、执行后的界面仍是英文）；输入命令名时按映射表替换，参数补全透传 |
| 兼容性自检 | `alt+c` 打开：逐条列出扩展依赖的 pi 内部零件、能力接缝和按 feature 的安装计划；状态区分可用、降级、阻塞与关闭，升级 pi 后一眼看出哪块增强会退回原生行为 |

## 键位

| 键 | 作用 |
|---|---|
| `alt+i` | 打开/关闭会话信息面板 |
| `/context` | 打开/关闭上下文占用面板（命令） |
| `alt+r` | 打开工具 / 技能 / 扩展 / MCP 面板 |
| `alt+h` / `/history` | 打开/关闭历史问答视图（`n`/`p` 跳上/下一轮，`a` 切全部/最近 60 轮，`g`/`G` 首尾；弹窗内划选自动复制）；相对文件链接按会话工作目录解析，链接目标显示遵循 `markdown.showLinkUrls` |
| `alt+c` | 打开/关闭兼容性自检面板（滚动：`↑↓` `PgUp`/`PgDn` `g`/`G`，`Esc` 关闭） |
| 曲别针图标（信息条行首）/ `alt+o` | 打开文件选择弹窗（分层浏览：列表首行固定 `..(返回上一层)`，单击/双击/Enter 均只返回一层；单击目录或文件只选中，双击目录打开进入、双击文件或按 `Enter` 直接插入并关闭；顶部过滤框可打字筛选当前目录，滚轮或方向键移动高亮选中项（与模型列表一致），`Enter` 插入文件/进入目录，`Esc`、再按 `Alt+O` 或点弹窗外关闭；路径行显示 `当前[位置]：路径`，点其中 `[位置]` 只列盘符单击切盘（再点一次返回）；无斜杠命令） |
| 状态栏第一行模型名 | 在模型名正上方弹出带搜索框的模型选择列表（底边贴入口、宽高随终端动态夹取）（与 `alt+i` 共用 `modelsFromContext`，合并会话限定模型和当前可用模型并按供应商与模型 ID 去重；顶部搜索框打字按 id/provider 多关键词过滤，`Enter` 或单击切换；滚轮/方向键移高亮，点弹窗外任意处自动关闭，或再点模型名 / `[关闭]` / `Esc` 关闭；生成中或模型切换在途时提示并拒绝新开，同入口仍可关闭） |
| 状态栏第一行思考强度 | 在思考文字正上方弹出当前模型支持的思考档位列表（同款自适应布局）（档位直接委托 `@earendil-works/pi-ai/models` 的 `getSupportedThinkingLevels`，非推理/未知模型仅 `off`，与 `alt+i` 一致；当前档位 `●` 标绿，滚轮移动高亮、单击即切 `pi.setThinkingLevel`；再点思考文字、`[关闭]` 或 `Esc` 关闭；生成中或模型切换在途时同样拒绝新开） |
| `alt+i` 内 `Tab` / `↑↓` | 切换焦点行（会话名 / 模型 / 思考强度） |
| `alt+i` 内 `Enter` | 会话名 → 改名；模型/思考 → 打开下拉列表 |
| `alt+i` 内 `←→` | 快速切换模型 / 思考档位 |
| `alt+i` 内 `r` | 重新取一次数据快照 |
| `alt+i` 内 `Esc` | 关闭（下拉打开时先收起下拉） |
| `alt+i` 内编辑 / 过滤 | 会话名草稿与下拉过滤支持增强键盘协议（CSI-u）和括号粘贴；草稿状态机与状态栏会话名共用 `session-name.ts` |
| `alt+i` 内鼠标 | 点行聚焦、点模型/思考的值展开下拉、点 `‹ ›` 快切、双击会话名改名、滚轮滚动 |

面板里的修改通过 Pi 的 setter（`setModel` / `setThinkingLevel` / `setSessionName`）应用到当前会话。Pi 会按其规则在会话记录中保存变更，不会因此改写 `settings.json` 里的全局默认值。

### 安装形态（重要）

三种加载方式——`settings.json` 的 `extensions` 直挂仓库的 `extensions/ui-style.ts`、`pi install` 安装包、复制到 `~/.pi/agent/extensions/deemo-style/index.ts`——**只选一种，不要同时启用**。两份实例都会执行工厂函数并注册原型补丁与快捷键，行为会叠加且难以排查。

消息块（技能横幅/摘要）没有 `ToolRenderContext`，直接用包里的 `keyHint`；Pi 的扩展加载器会把 `@earendil-works/pi-coding-agent` 映射到宿主自身，因此上面任一**单一**加载方式都能与 Pi 同实例。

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
- 结果弹窗与选择弹窗的鼠标拦截依赖宿主输入分发顺序；不同终端 / 复用器的分包行为可能不同，异常时仍可用键盘操作。
- 主题调色板注入按 Theme token 表弱引用记账（不依赖定时器或 `FinalizationRegistry`），丢弃的旧主题 Map 可回收，存活 Map 在会话结束 / 卸载时还原。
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
extensions/ui-style.ts        扩展入口
extensions/ui-style.modules/  按功能拆分的模块（共享层 + 各块 / 面板；模块表见 extensions/ui-style.modules/README.md）
tests/                        pure/behavior 测试 + static-check.mjs + run.sh
scripts/
  lib/pi-package.sh           找 pi 包目录与依赖目录（run.sh / smoke.sh 共用）
  sync-to-live.sh             （可选复制部署）仓库 → ~/.pi/agent/extensions/deemo-style/
  check-drift.sh              （可选复制部署）复用 sync-to-live --dry-run 检查一致性
  smoke.sh                    测试 + 干净 agent 目录安装 + 真实加载
  hooks/pre-commit            提交前跑 tests/run.sh
docs/                         ui-style-contract.md + adr/ + agents/
.scratch/                     进行中的工单与 spec（完结后清理，历史在 git）
GLOSSARY.md                   自造概念术语表
CHANGELOG.md                  更新说明（版本靠 git tag 表达）
```

`.scratch/` 只放进行中的工单 / spec，完结后清理（历史在 git）；规范入口见 `docs/agents/issue-tracker.md`。

## 测试

```bash
bash tests/run.sh
```

测试用 pi 自带的 jiti 加载器真实加载扩展，并断言具体行为（面板行宽、补丁所有权、下拉交互、鼠标命中、超长行封顶等）。`static-check.mjs` 同时检查缺失/未使用的 import、循环依赖、文档一致性与颜色字面量唯一出处。

`tests/run.sh` 默认把 `tsc` 类型错误当阻塞（`UI_STYLE_TSC_FATAL=0` 可放宽为仅提示）；`UI_STYLE_TSC_STRICT=1` 要求 `tsc` 与 `@types/node` 都存在并额外开启 `--strict`，缺任一或类型错误都直接失败；测试文件必须实际执行（未看到 `tests N` 计数也失败）。

## 许可证

MIT
