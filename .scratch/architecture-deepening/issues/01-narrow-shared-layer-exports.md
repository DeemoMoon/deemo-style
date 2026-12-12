# 01: 收窄共享层导出面

**What to build:** 共享层（主题原料、文本工具、内容版本、尾窗、路径、补丁槽位）只暴露真正被其它模块 import 的东西。现在有一批名字没有任何 import 方：有的是历史遗留（可以删），有的是为了单测开洞（需要改成显式参数化，而不是靠导出内部函数）。

**Blocked by:** None (can start immediately)

Status: done
Category: enhancement
**Done:** 2026-12-12 · 见本次提交（16 个零 import 导出 → 0；206 用例全绿）

## Comments

- 逐个定性：15 个降级为模块私有（`OSC_CSI_SOURCE` / `ANSI_SEQUENCE` / `CONTROL_CHARS` / `ASCII_ONLY` / `outputCache` / `getTextComponent` / `BlockTitleSpec` / `PreviewSource` / `ConnectorLineOptions` / `MESSAGE_ICON_WIDTH` / `BLOCK_INDENT_WIDTH` / `SKY_BLUE_RGB` / `PREVIEW_CONNECTOR_LEAD` / `LiveTailSource` / `LiveTailOptions`），1 个真死（`THINKING_YELLOW`，只剩声明）直接删。
- 共享层导出数 159 → 143，**零 import 方 = 0**。
- 唯一保留的「测试口子」`stripHomePrefix`：参数已显式化（`caseInsensitive`），注释里写明保留理由。
- **新发现（不在本单范围）**：另有 51 个导出**只被测试引用**。它们不是"没人用"，而是"公开面只有测试在消费"——数量远超本单预期，逐个改造会变成一次大改，已另起工单 10 做审计。

- [x] 逐个定性共享层里"没有任何 import 方"的导出：删除 / 降级为非导出 / 保留并就地注一句为什么
- [x] 只为单测存在的洞（例如需要"强制大小写敏感"才能覆盖另一条分支的路径工具）改成显式参数或可注入，不再靠导出内部实现
- [x] 导出面在 `modules/README.md` 的模块表里同步（每个模块写了哪些对外能力）
- [x] `tests/run.sh` 全绿：static-check 无未使用 import、无循环依赖，`tsc` 默认与 `--strict` 均 0 错
- [x] CHANGELOG「未发布」记一条（删了哪些、为什么留了哪些）