# 08: pi 契约镜像类型拆成独立模块（C6c）

**What to build:** 文本模块里还混着一层"pi 私有结构的形状镜像"——工具渲染上下文、工具结果、渲染选项、键位提示函数等等。这是适配器（描述外部契约），不是文本工具；它随 pi 升级而变，而文本工具不随。分开后，"pi 改字段了要动哪里"一眼可见。

**Blocked by:** 07（文本模块的最后一刀，等前面两刀落地）

Status: done
Category: enhancement
**Done:** 2026-12-12 · 见本次提交（`pi-shapes.ts` 落盘；204 用例全绿）

## Comments

`text.ts` 里的外部契约镜像（占用快照 / usage / thinking 块 / 消息最小形状 / 工具渲染上下文 / 工具结果 / renderResult 选项 / keyHint，加 `resolveKeyHint` 助手）整块搬到 `pi-shapes.ts`，8 个消费方改直连。`pi-shapes.ts` 只 import pi 包本身，不依赖任何业务模块。`text.ts` 仍保留消费这些类型的函数（`promptTokens` / `cacheHitRateFromTotals` / `contextUsageCached` / `formatIndentedPreview`）。

- [x] 外部契约的镜像类型与它的解引用助手单独成块，文本模块里不再出现这些形状
- [x] 消费方直连新块；新块不 import 任何业务模块（只描述外部契约）
- [x] 行为不变（只有类型与薄助手搬家，`tsc` 兜住一切）
- [x] 既有用例全绿，static-check（含循环依赖检测）与 `tsc`（默认 + `--strict`）通过
- [x] `modules/README.md` 与 CHANGELOG 同步