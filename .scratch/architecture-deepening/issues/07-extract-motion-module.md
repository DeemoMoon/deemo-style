# 07: 扫光与节拍器拆成独立模块（C6b）

**What to build:** 主题模块里住着 11 个互不相关的簇，其中"扫光"（时间戳 → 相位 → 逐字符 SGR，带自己的缓存）和"动画节拍器"（单例定时器 + 订阅表）与静态色板毫无关系。让它们各自成块，主题模块回到"颜色 + 对齐 + 图标 + 开关"。

**Blocked by:** 06（同两文件连续切分，先腾出压缩原因那段）

Status: done
Category: enhancement
**Done:** 2026-12-12 · 见本次提交（`motion.ts` 落盘；204 用例全绿）

## Comments

扫光族（`shimmerPosition` / `shimmerFrame` / `shimmerText` + 量化 SGR 缓存）与统一节拍（`ANIMATION_TICK_MS` + `subscribeAnimationTick`）合到 `motion.ts`；依赖只有 `motion → theme`（颜色基元）。`mixRgb` / `perCharGradient` 留在 `theme.ts`——它们是颜色原语，输入框呼吸文案也在用，不算动画。行为零变化。

- [x] 扫光族（相位/帧/逐字符渐变/整段扫光 + 自己的 SGR 缓存）单独成块，接口只留调用方要用的那几个
- [x] 动画节拍（统一间隔 + 订阅/退订）单独成块，不再和文本格式化同住
- [x] 主题模块只剩 `FEATURES`、色板与粗体转义、对齐几何、图标、预览预算与块正文宽度口径
- [x] 行为不变：标题扫光的观感、月相/呼吸的节拍与原来一致（既有用例全绿）
- [x] static-check 与 `tsc`（默认 + `--strict`）通过；`modules/README.md` 与 CHANGELOG 同步