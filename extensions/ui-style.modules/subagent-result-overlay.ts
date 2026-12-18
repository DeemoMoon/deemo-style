/** 单子代理结果弹窗的内容适配：结论 / 失败原因；外壳由 result-overlay.ts 复用。 */
import { cleanText } from "./ansi.ts";
import { showResultOverlay } from "./result-overlay.ts";
import { BOLD_OFF, BOLD_ON, ICON_CLOCK, PALETTE_MUTED, RESET_FG, sgr } from "./theme.ts";
import {
	ICON_SUBAGENT, resultMark, resultText, statusMarkText, type SubagentResultLike,
} from "./subagent-data.ts";

/** 标题行：`󰒾 子代理 · role · ⏱ 耗时 · ✔`（状态标记沿用块标题那套颜色）。 */
export function childResultTitle(result: SubagentResultLike, elapsed?: string): string {
	const timer = elapsed === undefined ? "" : `${sgr(PALETTE_MUTED)} · ${ICON_CLOCK} ${elapsed}${RESET_FG}`;
	return (
		`${ICON_SUBAGENT} ${BOLD_ON}子代理${result.role ? ` · ${result.role}` : ""}${BOLD_OFF}${timer}` +
		statusMarkText(resultMark(result))
	);
}

export function showChildResultOverlay(result: SubagentResultLike, elapsed?: string): Promise<void> {
	return showResultOverlay({
		title: childResultTitle(result, elapsed),
		body: cleanText(resultText(result)),
	});
}
