# 02: 提示词与技能归属

**What to build:** 在原有弹窗中展示实际发送的提示词、工具说明和技能条目。用户既能区分 Pi 提供的文字与自己编写的指令，也能看到各工具和技能真正送出了哪些内容。

**Blocked by:** 01 · 实发工具与快照失效

Status: done
**Done:** 2026-12-17 · `3da1cd6`
Category: enhancement

- [x] 「提示词」分别展示发送前快照中的 Pi 内置系统提示词、用户级和项目级 `AGENTS.md`、可识别的各扩展提示词。两份同名文件可以区分；只算快照里实际出现的指令正文。
- [x] 按发送前快照中的工具字段归属名称、描述、参数结构、简介和可识别的专用规则。普通工具与 MCP 都归「工具」，Pi 写的通用规则和拼接文字不摊给工具。
- [x] 「技能」只展示快照中的技能名称和描述。Pi 拼接的公共说明、标签、分隔和路径定位信息归 Pi；未出现在快照的技能不凭安装或启用清单入账，手动加载正文不重复算作描述。
- [x] 无法解析的快照不硬贴到某个工具、技能、文件或扩展名下；没有快照或失联时标「未核实」。
- [x] 通过 `/context` 行为测试核对可见明细，分别覆盖同名文件、工具专用规则、技能公共包装和未发送条目。

## Comments

- **取证阻塞（Pi 1.10.0）：** `getSystemPrompt()`、`getSystemPromptOptions()` 和 `context_with_system` 都不是最终 provider 输入；`before_provider_request` 后续 handler 仍可替换载荷，`after_provider_response` 不返回请求体。对照[上游扩展事件类型](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/extensions/types.ts)，也未发现公开的最终请求体通知。
- Pi 的 OpenAI Responses 适配器将系统提示和普通消息放入 `input`，不是响应类型可回显的顶层 `instructions`。离线真实 Pi 样本证明后置 handler 能替换已观察到的系统提示与用户正文，而完成回显仍只提供当前实现能核实的顶层工具定义。对照实际工具定义可以认领回显里的描述和参数；不能用回显证明另发在系统提示中的简介和专用规则。
- OpenAI SDK 提供按响应 ID 查询输入项的接口，但需要额外的服务商请求及可取回的响应，Pi 的标准请求使用 `store: false`。不将修改存储设置、追加网络调用或拦截传输作为此扩展的降级方式。没有可靠来源前，这张工单不实施“已核实”分类。
- **按新口径解决：** 用户确认以发送前最后可见的 provider 请求快照作为观察对象，采用 Magpie 的字符估算与实报校准；不再要求证明传输层最终不可改写。实现已从 `before_provider_request` 解析系统提示、工具定义/规则、技能、用户/项目 `AGENTS.md` 与扩展段，并保留无快照/无法解析时的「未核实」。
