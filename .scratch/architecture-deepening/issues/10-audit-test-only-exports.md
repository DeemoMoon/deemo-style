# 10: 审计「只被测试引用」的导出

**What to build:** 共享层与功能模块里有 51 个导出，除测试外没有任何 import 方（`ACCENT_SUBAGENT` / `stripBackgroundSgr` / `clockElapsedMs` / `tailByBytes` / `utf8Bytes` / `setOverlayUiForTest` …）。其中大多数是**设计上的测试接缝**（本仓库的口径是「纯函数可单测」，测试直接调纯函数是刻意的），但也有几个是内部实现泄漏。逐个定性，把泄漏的那批改成参数化/更高接缝，并把定性的判据写成一条约定。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent
**Done:** 2026-12-12 · 见本次提交（51 → 49，删 2 个真死；判据写进 modules/README）

## Comments

定性结果（49 个，逐条列在下面）。判据按 `modules/README.md` 的「测试面」四条：

- **算法 / 纯函数 / 组件（34）**：`ChildResultOverlay`、`CompactionIndicatorView`、`applyPreviewEdits`、`chainWindowChildren`、`childActivityVersion`、`childModel`、`childThinkingLevel`、`clockElapsedMs`、`compactionTitle`、`hitRateAccent`、`isEnabledByPatterns`、`levelOf`、`levelRgb`、`messageChars`、`modelLabel`、`normalizeForFuzzyMatch`、`recordCompactionResult`、`replyStartScrollDirection`、`resolvePreviewPath`、`shimmerPosition`、`shouldHideEarlyMs`、`statusMarkGlyph`、`stripBackgroundSgr`、`stripHomePrefix`、`summaryTokens`、`tailByBytes`、`tailVisualRows`、`textsFromPreparation`、`transformUserMarkdown`、`trimZero`、`utf8Bytes`、`wheelDirection`、`windowedChildren`、`workingMessage` —— 没有更高层入口能同样精确地观测到它们。
- **契约常量（10）**：`ACCENT_SUBAGENT`、`BRANCH_SUMMARY_TEXT`、`CHROME_PAD`、`ICON_BRANCH`、`ICON_COMPACTION`、`IMAGE_CHARS`、`LEVEL_COLORS`、`SHIMMER_PERIOD_MS`、`SUMMARY_SCROLL_MS`、`SUMMARY_WINDOW_LINES` —— 测试断言的是对外承诺的值。
- **参照实现（2）**：`computeSessionStats`、`collectUsageByKind` —— 生产只用增量版（`create*Computer`），这两个是测试的基准。
- **测试钩子（1）**：`setOverlayUiForTest` —— 显式命名的注入点。
- **patch 生命周期（2）**：`patchSummaryStatusIndicators` / `unpatchSummaryStatusIndicators` —— 行为测试要驱动 patch/unpatch 两半。
- **应删（已删 2）**：`formatDateTime`（零调用）、`COMPACTION_TEXT`（06 之后与 `compactionLabel()` 重复的常量，测试改为断言 `compactionLabel(undefined, "running")`）。

**没有做「降到私有」的大改**：那 34 个纯函数若降为私有，只能改成经渲染层间接断言，精确度会掉；它们不构成"泄漏"——泄漏的判据是"有更高层入口却去测内部步骤"，这批恰恰没有。

- [x] 逐条定性这 51 个导出：**设计接缝**（纯函数、测试直接覆盖就是它的用法）/ **实现泄漏**（测试穿过接口去摸内部步骤）/ **应删**
- [x] 「实现泄漏」那批改成显式参数、可注入依赖，或改到更高接缝上测（例如通过 `formatIndentedPreview` 而不是 `tailByBytes`）
- [x] 把判据写进 `extensions/ui-style.modules/README.md` 的测试一节：什么样的导出算合法测试面
- [x] 既有用例保持全绿（允许重构测试，不允许删掉断言）；static-check 与 `tsc`（默认 + `--strict`）通过
- [x] CHANGELOG 记一条（删了几个、改了几个、留了几个及理由）
