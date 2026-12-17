# 共享层不设 barrel：消费者直连切面

删掉 `core.ts`（18 行、6 行 `export *`、148 个名字、0 行实现），当次迁移把消费者改为直接从 6 个平级模块 import：`theme.ts`（token 与 `FEATURES`）、`text.ts`（数字/时长/结果文本格式化）、`content-version.ts`（缓存键）、`tail.ts`（按宽度缓存与尾窗）、`path-text.ts`（路径显示）、`prototype-patch.ts`（补丁槽位接缝）。

删 barrel 后共享层继续按职能拆分（`text-preview.ts`、`connector-text.ts`、`block-clock.ts`、`block-header.ts`、`tool-target.ts`、`theme-palette.ts` 等）：**完整枚举与计数以 `extensions/ui-style.modules/README.md` 的「共享层」段为准，并由 `tests/static-check.mjs` 校验**。原则不变：仍是没有 barrel 的平级模块，消费者直接 import。

原因：barrel 把「我要哪一层」这件事从 import 语句里抹掉了——`import { ACCENT_GREEN, sgr, formatTokens } from "./core.ts"` 分不出哪个是配色、哪个是格式化；同时 27/148 个导出没有任何外部消费者（其中 2 个完全没人用），却和真正在用的名字共享一个裸命名空间；`export *` 一旦出现同名导出是**静默**丢弃，报错点会离改动点几十个文件远。

## Considered Options

- **保留 `core.ts`，把 `export *` 换成具名 re-export**：能消掉同名遮蔽风险，但接口面还是 148 个名字，「这段代码属于哪一层」仍旧看不出来。
- **只给测试保留 `core.ts`**：等于留两条进口，生产代码和测试对同一个名字走不同路径，正是要解决的问题。
- **按切面再包一层（`tokens.ts` / `clock.ts` / …）**：名字与现有文件重复（`text.ts` 已经叫 text），且多一层纯转发，删除测试过不了（删掉它复杂度不集中，只是搬了位置）。

## Consequences

- **新增一个共享层符号时只碰它的归属文件**，不用同步改一处 barrel；改错层级（把格式化塞进 theme）在 code review 里看得见。
- **import 块变多但更短**：`panels.ts` 从 1 个 43 名字的 import 变成 `theme` / `text` / `tail` 三块；单文件最多 5 块（`summary-blocks.ts`）。
- **`import` 语句成为唯一的事实来源**，因此 `tests/static-check.mjs` 的三条检查（用了别人的导出却没 import / 未使用 import / 循环依赖）继续是有效护栏——循环依赖检测不再需要绕开 `export *`。
- 这次改动是纯机械的（365 个名字、23 个文件），**行为零变化**，靠 `tsc` + 203 条用例验收。
