# 收敛规则在纯函数，待收敛值留在组件

刚切换模型时 `ctx.model` 可能慢一帧。跨面板的**规则**（ctx 追上即清 / 未追上即用本地值覆盖并换下标 / 清单外只换模型）全部在纯函数 `reconcileModel()` 里，**待收敛的那个值**（`modelOverride`）作为渲染状态留在面板组件的私有字段。

这么定的原因：待收敛值是"这个面板正等着 ctx 追上来"的临时事实——面板一关就没了，跨面板、跨会话都没有意义，也不属于任何域概念。把它包成一个小状态对象只会多一层没有任何行为的转发（进出都是 `ModelLike | undefined`，没有不变量可藏），而规则已经在纯函数里；`refresh()` 现在只剩「跑一遍纯函数、把结果写回去」两行。

## Considered Options

- **包成 `ModelSwitchPending` 状态对象**：没有行为可藏，只是给一个可选值加个壳——是 Middle Man。
- **把待收敛值放进 `SessionInfoView`**：视图就变成了"带瞬时状态的快照"，而视图每帧重建、还要被 `reconcileModel` 返回，语义会打架。

## Consequences

- **规则只能写在 `reconcileModel` 里**：新增一条（比如"切到同一 provider 的模型时不下标"）要改纯函数 + 加断言，不许在组件的 `refresh()` 里加 if。
- **组件只存值、不存规则**：`modelOverride` 的赋值点只有一个（`setModel` 成功之后）。
- 这条判断记录为 ADR，避免把渲染状态误提升为跨组件或跨会话的域状态。
