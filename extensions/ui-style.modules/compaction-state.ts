/**
 * 压缩原因（pi 在 `session_before_compact` / `session_compact` 里给的 `reason`）
 * 与它对应的文案。
 *
 * 为什么单独成块：这三条路径共用同一套渲染，但文案要区分「手动 / 阈值自动 /
 * 溢出恢复」。原因是**共享状态**——压缩摘要块在事件里写，输入框的 Loader 指示器
 * 补丁读（Loader 补丁拿不到结构化 reason，只能读共享状态）。以前它住在
 * `text.ts` 的「统一动画节拍」那一节下面，和节拍器毫无关系，读代码找压缩原因
 * 得翻文本工具。
 *
 * 注意：这里是**可变全局**，不是缓存。同一个会话里可能被反复覆盖，`undefined`
 * 表示「当前没有压缩在进行」。
 */

/** 压缩的触发原因。 */
export type CompactionReason = "manual" | "threshold" | "overflow";

let activeCompactionReason: CompactionReason | undefined;

/** 写入当前压缩原因（`undefined` = 压缩结束 / 未在压缩）。 */
export function setActiveCompactionReason(reason: CompactionReason | undefined): void {
	activeCompactionReason = reason;
}

/** 读当前压缩原因；没有压缩在进行时返回 `undefined`。 */
export function getActiveCompactionReason(): CompactionReason | undefined {
	return activeCompactionReason;
}

/** 压缩文案（进行中 / 完成）按原因区分；未提供原因按手动处理。 */
export function compactionLabel(reason: CompactionReason | undefined, phase: "running" | "done"): string {
	if (reason === "overflow") return phase === "running" ? "溢出恢复中" : "溢出恢复完成";
	if (reason === "threshold") return phase === "running" ? "自动压缩中" : "自动压缩完成";
	return phase === "running" ? "手动压缩中" : "手动压缩完成";
}