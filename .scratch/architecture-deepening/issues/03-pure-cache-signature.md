# 03: 缓存签名变纯（C4a）

**What to build:** 子代理块的缓存签名号称是"纯函数、可单测"，实际内部读墙钟、写全局 LRU，而且节拍是随手写死的除数值；按宽度缓存的基类（块渲染、面板、技能横幅、启动页、摘要块都用它）自己不提供"带节拍的缓存键"，于是每个子类各自发明一套。让签名接受 `now`、让基类提供统一的 tick-aware 键：同一帧同一签名、跨节拍必换号，且不再有隐藏的时钟读取。

**Blocked by:** None (can start immediately)

Status: done
Category: enhancement
**Done:** 2026-12-12 · 见本次提交（`now` 入参 + `CachedView.renderNow` / `tick()`；205 用例全绿）

## Comments

块缓存签名改成必传 `now`（类型层面就绕不过去），节拍常量 `CHILD_SIGNATURE_TICK_MS` 命名；`CachedView.render()` 一帧只取一次钟，`renderNow` 同时供 `cacheKey(now)` 与 `renderLines()` 用，新增 `tick(now, tickMs)` 给各子类复用。5 个子类改为接收 `now`（assistant / panels / subagent-block / subagent-panel / summary-blocks），两处手写的 `Math.floor(Date.now()/50|100)` 改为 `this.tick(...)`。新增用例用「把 `Date.now` 换成抛异常」来证明签名不偷读墙钟。

- [x] 签名函数不再自己读时钟：`now` 作为入参传入（缺省由调用方给，测试可传假时间）
- [x] 按宽度缓存的基类提供统一的、带节拍的缓存键，各子类复用，不再各自算 `Date.now() / N`
- [x] 新增纯测试：同一 `now` 下同输入同签名；`now` 跨过一个节拍后签名必变；不传 `now` 时不隐式读时钟（用注入的假时钟断言零调用）
- [x] 既有 203 条用例全绿（行为不变），static-check 与 `tsc`（默认 + `--strict`）通过
- [x] `modules/README.md` 里该模块的描述同步（"纯函数"要么是真的，要么写清哪部分是注入的）
- [x] CHANGELOG 记一条

**收工时已知残留**：助手消息的思考块快照（`snapshot` / `joinedFor`）仍在 `Date.now()`——那段代码在 pi 组件的补丁里，拿不到 `CachedView.renderNow`（它不是 CachedView 子类）。签名与 `CachedView` 子类已全部收 `now`；这两处属「补丁路径只能自己取钟」，已在代码注释里说明。
