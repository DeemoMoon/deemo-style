# 02: 把 ANSI 清洗层拆成独立模块

**What to build:** 文本模块里混着"ANSI / 控制字符"这一整层：清洗、可见性判断、BOM、以及一串源码正则常量。这些是纯字符串处理、零 pi 依赖，和同一文件里的格式化、折叠预览、节拍器没有关系。拆出去后，谁要"把控制序列剥干净"就只有一处可去。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] ANSI / 控制字符层（`stripAnsi` / `cleanText` / `hasVisibleText` / `stripBom` 及它们的常量）自成一块
- [ ] 消费方直连新模块；文本模块里不再有这一族
- [ ] 新模块自带针对边界情况的用例（截断在 SGR 中间、OSC 标记、代理对）——若已有用例直接搬过去也算
- [ ] `tests/run.sh` 全绿（含 static-check 与 `tsc`）
- [ ] CHANGELOG 记一条