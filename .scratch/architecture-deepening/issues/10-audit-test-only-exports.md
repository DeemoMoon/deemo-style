# 10: 审计「只被测试引用」的导出

**What to build:** 共享层与功能模块里有 51 个导出，除测试外没有任何 import 方（`ACCENT_SUBAGENT` / `stripBackgroundSgr` / `clockElapsedMs` / `tailByBytes` / `utf8Bytes` / `setOverlayUiForTest` …）。其中大多数是**设计上的测试接缝**（本仓库的口径是「纯函数可单测」，测试直接调纯函数是刻意的），但也有几个是内部实现泄漏。逐个定性，把泄漏的那批改成参数化/更高接缝，并把定性的判据写成一条约定。

**Blocked by:** None (can start immediately)

Status: done
Category: enhancement
**Done:** 2026-12-12 · 见本次提交（51 → 49，删 2 个真死；判据写进 modules/README）

## Comments

定性结果：**53 个**（评审后修正；第一版扫描漏了 4 个「命名空间访问」型的用法——
`const { speedIcon, speedTier } = infobar`、`reading.shouldJumpToReplyStart`、
`overlayMod.childLastTextOutput`，它们既没被 `import {}` 也没被动态解构，所以第一版没数到）。
判据按 `modules/README.md` 的「测试面」五条：

- **算法 / 纯函数 / 组件（37）**：`ChildResultOverlay`、`CompactionIndicatorView`、`applyPreviewEdits`、`chainWindowChildren`、`childActivityVersion`、`childLastTextOutput`、`childModel`、`childThinkingLevel`、`clockElapsedMs`、`compactionTitle`、`hitRateAccent`、`isEnabledByPatterns`、`levelOf`、`levelRgb`、`modelLabel`、`normalizeForFuzzyMatch`、`recordCompactionResult`、`replyStartScrollDirection`、`resolvePreviewPath`、`shimmerPosition`、`shouldHideEarlyMs`、`shouldJumpToReplyStart`、`speedIcon`、`speedTier`、`statusMarkGlyph`、`stripBackgroundSgr`、`stripHomePrefix`、`summaryTokens`、`tailByBytes`、`tailVisualRows`、`textsFromPreparation`、`transformUserMarkdown`、`trimZero`、`utf8Bytes`、`wheelDirection`、`windowedChildren`、`workingMessage`
- **契约常量（10）**：`ACCENT_SUBAGENT`、`BRANCH_SUMMARY_TEXT`、`CHROME_PAD`、`ICON_BRANCH`、`ICON_COMPACTION`、`IMAGE_CHARS`、`LEVEL_COLORS`、`SHIMMER_PERIOD_MS`、`SUMMARY_SCROLL_MS`、`SUMMARY_WINDOW_LINES` —— 判据是**唯一出处**；重复常量不算（`COMPACTION_TEXT` 就是这样被删的）。
- **参照实现（3）**：`collectUsageByKind`、`computeSessionStats`、`messageChars` —— 生产不调用；`messageChars` 是对照 pi `estimateTokens()` 的逐条基准（评审指出我第一版把它错归到「算法」）。
- **测试钩子（1）**：`setOverlayUiForTest`
- **patch 生命周期（2）**：`patchSummaryStatusIndicators`、`unpatchSummaryStatusIndicators`
- **应删（已删 2）**：`formatDateTime`（零调用）、`COMPACTION_TEXT`（与 `compactionLabel()` 重复的常量）。

**关于「不允许删掉断言」**：本单删了 2 条断言，但都不是「删掉覆盖」——
`formatDateTime` 那条随函数一起消失（函数已无生产调用）；`COMPACTION_TEXT` 那条改成了**字面值**
断言（评审指出我第一版把期望值取自 `compactionLabel()`，等于同义反复，已改回 `includes("压缩上下文中")`）。
`compactionLabel` 三态的字面断言仍在 `tests/behavior.test.ts` 的压缩文案用例里。

**没有做「全降私有」的大改**：那 37 个若降为私有，只能改成经渲染层间接断言，精确度会掉；
泄漏的判据是「有更高层入口却去测内部步骤」，这批恰恰没有。

**接上工单 02 的悬空指针**：02 收工时写「`takeTail` 的 SGR 知识留给工单 10 定性」。本单复核结论：**保留在 `text.ts`**。按 SGR 边界回退切点是 `takeTail` 自己的职责（切点不能落在未结束的转义序列里），把这段知识搬进 `ansi.ts` 等于把 `takeTail` 也搬过去；而 `tailByBytes` 已经是同一个道理的先例（测试直接断言它的字节算术）。所以这不是「实现泄漏」，是「算法就在这个函数里」。
