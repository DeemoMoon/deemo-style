# 02: 把 ANSI 清洗层拆成独立模块

**What to build:** 文本模块里混着"ANSI / 控制字符"这一整层：清洗、可见性判断、BOM、以及一串源码正则常量。这些是纯字符串处理、零 pi 依赖，和同一文件里的格式化、折叠预览、节拍器没有关系。拆出去后，谁要"把控制序列剥干净"就只有一处可去。

**Blocked by:** None (can start immediately)

Status: done
Category: enhancement
**Done:** 2026-12-12 · 见本次提交（`ansi.ts` 落盘；204 用例全绿）

## Comments

纯搬家：`text.ts` 里 ANSI/C0 一族 + BOM 整块移入 `ansi.ts`（含 `OSC_CSI_SOURCE` / `ANSI_SEQUENCE` / `LEADING_*` / `CONTROL_CHARS`）。6 个消费方 + 测试改为直连，`text.ts` 只保留 `cleanText` 一处内部调用。补了一条此前没有的用例：`LEADING_CONTROL` 只认行首控制序列、行中间的 SGR 不算前缀（用户消息左移一列依赖这个口径）。

- [x] ANSI / 控制字符层（`stripAnsi` / `cleanText` / `hasVisibleText` / `stripBom` 及它们的常量）自成一块
- [x] 消费方直连新模块；文本模块里不再有这一族
- [x] 新模块自带针对边界情况的用例（截断在 SGR 中间、OSC 标记、代理对）——若已有用例直接搬过去也算
- [x] `tests/run.sh` 全绿（含 static-check 与 `tsc`）
- [x] CHANGELOG 记一条

**收工时已知残留**：`takeTail` 的「按 SGR 边界回退切点」仍留在文本模块——它需要知道 ANSI 序列的形状，但把它搬走等于搬 `takeTail` 本身（那是文本工具）。这一条留给工单 10 一并定性。
