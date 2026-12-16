/** 子代理结果弹窗的内容适配：沿用原结论和错误证据，外壳由 result-overlay.ts 复用。 */
import { cleanText } from "./ansi.ts";
import { showResultOverlay } from "./result-overlay.ts";
import { BOLD_OFF, BOLD_ON, ICON_CLOCK, PALETTE_MUTED, RESET_FG, sgr } from "./theme.ts";
import {
	ICON_SUBAGENT, childFirstTextOutput, failureText, statusMark, statusMarkText, type SubagentChildLike,
} from "./subagent-data.ts";

/**
 * 弹窗里显示的结论 = **最后一条 assistant 消息里的最后一个 text 块**。
 *
 * 与 `childFirstTextOutput()` 的差别要留意：那个函数为了跟 pi 的 `getFinalOutput()`
 * 对齐，取的是最后一条 assistant 消息里的**第一个** text；一条消息里往往是
 * 「先说明一下 → 调工具 → 结论」，取第一个就会把过程当前言显示出来。
 * 弹窗的用途就是"只看结果"，所以这里取**最后一个** text，没有就继续往前找。
 */
export function childLastTextOutput(child: SubagentChildLike): string {
	for (let i = child.messages.length - 1; i >= 0; i--) {
		const message = child.messages[i];
		if (message?.role !== "assistant") continue;
		const content = message.content ?? [];
		for (let j = content.length - 1; j >= 0; j--) {
			const part = content[j];
			if (part?.type === "text" && typeof part.text === "string" && part.text.trim()) {
				return part.text.trim();
			}
		}
	}
	return childFirstTextOutput(child.messages).trim() || "(无输出)";
}

/** 标题行：`\uF4BE 名称 · ⏱ 耗时 · ✓`（状态标记复用块标题那一套，颜色一致）。 */
export function childResultTitle(child: SubagentChildLike, elapsed?: string): string {
	const timer = elapsed === undefined ? "" : `${sgr(PALETTE_MUTED)} · ${ICON_CLOCK} ${elapsed}${RESET_FG}`;
	return (
		`${ICON_SUBAGENT} ${BOLD_ON}${child.agent}${BOLD_OFF}${timer}` +
		statusMarkText(statusMark([child], false))
	);
}

export function showChildResultOverlay(child: SubagentChildLike, elapsed?: string): Promise<void> {
	return showResultOverlay({
		title: childResultTitle(child, elapsed),
		body: cleanText(failureText(child) ?? childLastTextOutput(child)),
	});
}
