# 收敛规则在纯函数，待收敛值留在组件

刚切换模型时 `ctx.model` 可能慢一帧。跨面板的**规则**（ctx 追上即清 / 未追上即用本地值覆盖并换下标 / 清单外只换模型）全部在纯函数 `reconcileModel()` 里，**待收敛的那个值**（`modelOverride`）作为渲染状态留在面板组件的私有字段。

这么定的原因：待收敛值是"这个面板正等着 ctx 追上来"的临时事实——面板一关就没了，跨面板、跨会话都没有意义，也不属于任何域概念。把它包成一个小状态对象只会多一层没有任何行为的转发（进出都是 `ModelLike | undefined`，没有不变量可藏），而规则已经在纯函数里；`refresh()` 现在只剩「跑一遍纯函数、把结果写回去」两行。

## 模型来源、会话锁与生成期限制

跨入口共享的模型业务统一在 `model-selection.ts`，与 `modelOverride` 分开：

- **统一模型来源**：`modelsFromContext()` 取 `scopedModels`（优先）与 `modelRegistry.getAvailable()`，按 `provider/id` 去重；状态栏模型弹窗与 `alt+i` 共用这一份，不再各自合并。
- **会话内切换锁**：`runModelChange()` 是所有 `pi.setModel` 路径的唯一 runner。同一会话同一时刻只允许一个在途变更；成功、拒绝、异常、迟到结算和宿主 reset 都释放锁，旧会话或旧 reset 的锁不挡新入口也不误清新锁；`alt+i` 与状态栏（模型 / 思考入口）共用该锁和 `modelChangeBlock()`。
- **生成期间限制**：入口与提交统一先查 `modelChangeBlock()` —— 有在途切换返回 `pending`，非空闲（正在生成）返回 `generating`；提示文案只由 `modelChangeBlockMessage()` 给出，入口与底框共用。被阻止时拒绝切换，但同一入口重按仍可关闭。
- **与本地渲染状态独立**：清单、锁和检查属于会话级共享规则；`modelOverride` 仍是各面板私有的渲染状态（面板一关就没了，不放进 `model-selection.ts`），只由 `reconcileModel()` 消费和清除。

## Considered Options

- **包成 `ModelSwitchPending` 状态对象**：没有行为可藏，只是给一个可选值加个壳——是 Middle Man。
- **把待收敛值放进 `SessionInfoView`**：视图就变成了"带瞬时状态的快照"，而视图每帧重建、还要被 `reconcileModel` 返回，语义会打架。
- **把模型清单、切换锁和 `modelOverride` 都收进一个共享状态**：清单和锁确实跨入口共享（已放 `model-selection.ts`），但 `modelOverride` 是视图私有的临时渲染状态；混在一起会模糊面板关闭/跨会话的边界。

## Consequences

- **规则只能写在 `reconcileModel` 里**：新增一条（比如"切到同一 provider 的模型时不下标"）要改纯函数 + 加断言，不许在组件的 `refresh()` 里加 if。
- **组件只存值、不存规则**：`modelOverride` 的赋值点只有一个（`setModel` 成功之后）。
- **模型入口与提交只走 `model-selection.ts`**：清单用 `modelsFromContext()`，阻止判定用 `modelChangeBlock()`，切换用 `runModelChange()`；`alt+i` 与状态栏不再各留一套。
- **`modelOverride` 保持视图私有**，不随共享锁提升为域状态。
- 这条判断记录为 ADR，避免把渲染状态误提升为跨组件或跨会话的域状态。
