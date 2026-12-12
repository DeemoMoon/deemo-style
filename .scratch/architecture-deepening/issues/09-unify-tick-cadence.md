# 09: 统一动画节拍口径（C4b）

**What to build:** 现在同一屏上活着四套节拍：子代理块签名按 50ms 取整、摘要块按 100ms、思考块另有 50/150ms 两档、全局统一节拍是 100ms，而基类缓存键自己不提供节拍、每个子类各自发明。收敛成一个定义后，"这一帧为什么没重绘""哪个块冻住了"只需要看一处。

**这是本 spec 里唯一会改变观感的一票**：重绘频率会变（可能更快也可能更慢），必须靠验收用例证明"不会冻住、不会抖动、不会把重绘次数推到任务期不可接受的水平"。

**Blocked by:** 03（先让签名变纯、节拍成为显式入参，否则无从统一）

Status: done
Category: enhancement
**Done:** 2026-12-12 · 见本次提交（三类数落进 `motion.ts`；206 用例全绿）

## Comments

Grilling 结论（两轮）：**保留两层**——节拍（`ANIMATION_TICK_MS`）与缓存粒度（只能是节拍或它的一半）；`THINKING_REFRESH_MS` 属**观感参数**、不进两档；节拍值维持 100ms 不动。

落地：`CHILD_SIGNATURE_TICK_MS` / `SUMMARY_TICK_MS` / `SHIMMER_FRAME_MS` / `ASSISTANT_STREAM_FRAME_MS` 全部并成 `SIGNATURE_TICK_MS`(=节拍) 与 `SIGNATURE_TICK_FAST_MS`(=节拍÷2)；`THINKING_REFRESH_MS` / `WORKING_INTERVAL_MS` / `BREATH_PERIOD_MS` / `HOURGLASS_FRAME_MS` / `SHIMMER_PERIOD_MS` 集中到 `motion.ts` 的观感参数一节，各模块改成 import。

行为变化只有一个：扫光帧号粒度 40ms → 50ms（10fps 下不可见）。其余数值与原来完全相同——**这张票原本预期会改观感，实际收敛下来是零观感变化**，因为模型 B 保住了现有数值。

- [x] 节拍只有一个定义处；各处不再出现写死的 `1000/N` 常量
- [x] 在"观感"与"每次任务的重渲染次数"之间做一次显式取舍，并把结论写进 CHANGELOG（哪个块变快、哪个变慢）
- [x] 验收用例：运行中的块（子代理 / 摘要 / 思考 / 工具尾窗）在内容持续变化时不被缓存冻住；内容不变时不重复重渲染
- [x] 极端情况不退化：高速流式（约 200 tok/s）末行完整、整段无换行的思考块不把窗口撑高
- [x] 既有用例全绿，static-check 与 `tsc`（默认 + `--strict`）通过
- [x] 若结论是"某两处必须保留不同节拍"，在 ADR-0001 的相邻决定或一条新 ADR 里记下理由