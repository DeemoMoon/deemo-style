# 补丁统一走槽位接缝（`prototype-patch.ts`）

所有猴子补丁（原型方法、共享对象字段、主题的 `Map` token）都走同一个槽位接缝：`patchPrototypeSlots` / `unpatchPrototypeSlots` / `prototypeOriginal` 与 `patchMapSlots` / `unpatchMapSlots`，实现集中在 `prototype-patch.ts`。

**生命周期分两种，但规则同一套（只恢复仍归我们所有的）：**

- **工厂期就该在的补丁**（助手消息、技能横幅、`!` 框、用户消息 pad、摘要块、Loader 指示器）走 `lifecycle.ts` 的 `withPrototypePatch`：工厂期打、`session_start` 重打、`session_shutdown` 恢复。
- **随实例/外观才出现的补丁**（主题 token 要等 `Theme` 实例出现，`selectList.selectedText` 要等 `RoundedEditor` 被构造）没有工厂期可打的对象，由各自模块在自己的 `session_shutdown` 里回滚（主题 token 在 `theme-palette.ts`、`selectList` 在 `editor.ts`）；下一条消息渲染或下一个编辑器构造就是重新接管。

这么定的原因：这套骨架原本在四个补丁模块里各抄一遍（哨兵语义还各不相同），后来统一到 `theme.ts`——一个配色模块里住着与配色无关的机制，而"什么时候回滚"又住在 `lifecycle.ts`，回滚知识于是分成三处。接缝只留一处后，每个补丁模块只声明"我拥有哪个对象的哪几个槽位"。

## Considered Options

- **机制留在 `theme.ts`**：改动最小，但会让"配色"继续兼任"补丁基础设施"，`/reload` 的回滚路径每加一个补丁就多一个入口。
- **每类补丁各写一份（原型一份、主题 token 一份、selectList 一份）**：三份骨架必然漂移，`unpatch` 失权路径就是漏写一条就泄露的地方。
- **主题 token 仍用"记一个 `Theme` 实例 + 两个 token"的写法**：这正是被修掉的 bug——pi 切外观会新建 `Theme` 实例，只记最后一个会让旧实例永久留成黄字。

## Consequences

- **Map 槽位的记账放在模块级 `WeakMap`（map → key → 槽位），不放在 Map 本身。** 主题的 `fgAnsi` / `bgAnsi` 会被 pi 当作 token 表读取，往里塞 `prefix:original:xxx` 会被读出来，所以不能沿用原型那一套"记账写在目标对象上"的做法。**不要为了统一形状而把记账挪回 Map 里。**
- **主题 token 按实例记账（`theme-palette.ts` 模块级 `Set<PaletteTheme>`），unpatch 时逐个还原。** 看起来"总是同一个 theme"，但切换到浅色外观时 pi 会换实例。**不要简化回单个 `savedTheme`。**（历史上这份记账在 `user-message.ts`，已随主题注入一起迁到 `theme-palette.ts`。）
- **unpatch 只还原"当前值仍是我们的"槽位，失权即放手。** 这是所有权语义，不是健壮性可选项：第三方（pi 升级、另一个扩展）改写后强行覆盖会把别人的补丁吃掉。
- 运行时行为因此变了（关功能/会话结束后主题 token 与命令菜单箭头都会真正还原）。这类"只在关功能时才看得见"的回归很容易漏测，测试面是 `tests/pure.test.ts` 的槽位用例加 `tests/behavior.test.ts` 的「多 Theme 实例全部还原」。
- **已知取舍（暂不去重）**：`theme-palette.ts`（`Theme` 的 token 表）与 `editor.ts`（`selectList`）各自维护一份「模块级 `Set` 记已打补丁的实例 + 逐个还原」的同形骨架。**不要因为形状相同就合成一个通用工具**——两者唯一的共同点就是那 6 行，合成后要引入第三层抽象（泛型 `target` + 还原回调）才能盖住差异，反而更难读；真要合并时先看 `withPrototypePatch` 能不能直接承担。

## 相邻问题

`core.ts` 当时仍是把共享层 `export *` 出来的裸命名空间（148 个名字、0 行实现）。它随后被删掉了：**ADR-0002** 把"从 import 看不出要哪一层"一并解决，补丁机制不再有第二个入口。
