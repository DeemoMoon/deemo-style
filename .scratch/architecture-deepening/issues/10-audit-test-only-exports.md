# 10: 审计「只被测试引用」的导出

**What to build:** 共享层与功能模块里有 51 个导出，除测试外没有任何 import 方（`ACCENT_SUBAGENT` / `stripBackgroundSgr` / `clockElapsedMs` / `tailByBytes` / `utf8Bytes` / `setOverlayUiForTest` …）。其中大多数是**设计上的测试接缝**（本仓库的口径是「纯函数可单测」，测试直接调纯函数是刻意的），但也有几个是内部实现泄漏。逐个定性，把泄漏的那批改成参数化/更高接缝，并把定性的判据写成一条约定。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 逐条定性这 51 个导出：**设计接缝**（纯函数、测试直接覆盖就是它的用法）/ **实现泄漏**（测试穿过接口去摸内部步骤）/ **应删**
- [ ] 「实现泄漏」那批改成显式参数、可注入依赖，或改到更高接缝上测（例如通过 `formatIndentedPreview` 而不是 `tailByBytes`）
- [ ] 把判据写进 `extensions/ui-style.modules/README.md` 的测试一节：什么样的导出算合法测试面
- [ ] 既有用例保持全绿（允许重构测试，不允许删掉断言）；static-check 与 `tsc`（默认 + `--strict`）通过
- [ ] CHANGELOG 记一条（删了几个、改了几个、留了几个及理由）
