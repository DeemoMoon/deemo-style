/** Pi `CodemodeToolDetails` 的运行进度适配器；工具块生命周期与正文窗口仍由共享层处理。 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { ToolPanelOptions } from "./panel-kit.ts";
import { isRecord } from "./pi-shapes.ts";
import { ToolBodyView } from "./panel-views.ts";
import {
	PALETTE_BAD, PALETTE_MUTED, PALETTE_OK, PALETTE_WARN, RESET_FG, sgr,
} from "./theme.ts";
import { spiralCometFrame } from "./motion.ts";
import { oneLine } from "./text-preview.ts";
import { toolDisplayName, toolTarget } from "./tool-target.ts";

const CALL_STATUS = {
	running: { mark: "", color: PALETTE_WARN },
	ok: { mark: "✔", color: PALETTE_OK },
	error: { mark: "✘", color: PALETTE_BAD },
	cancelled: { mark: "⊗", color: PALETTE_MUTED },
} as const;

type CallStatus = keyof typeof CALL_STATUS;
type NestedCall = { name: string; args: string; status: CallStatus };

/** 只消费本视图实际使用的子调用字段；其余形状或状态视为未知，退回文本窗口。 */
function nestedCalls(details: unknown): NestedCall[] | undefined {
	if (!isRecord(details) || !Array.isArray(details.calls) || details.calls.length === 0) return undefined;
	const calls: NestedCall[] = [];
	for (const call of details.calls) {
		if (!isRecord(call) || typeof call.name !== "string" || typeof call.args !== "string"
			|| typeof call.status !== "string" || !Object.hasOwn(CALL_STATUS, call.status)) return undefined;
		calls.push({ name: call.name, args: call.args, status: call.status as CallStatus });
	}
	return calls;
}

function callLine(call: NestedCall, theme: Theme, now: number): string {
	const { mark, color } = CALL_STATUS[call.status];
	const glyph = call.status === "running" ? spiralCometFrame(now) : mark;
	const slot = glyph + (visibleWidth(glyph) < 2 ? " ".repeat(2 - visibleWidth(glyph)) : "");
	const name = oneLine(toolDisplayName(call.name));
	const args = oneLine(call.args);
	return `${sgr(color)}${slot}${RESET_FG} ${theme.fg("text", name)}${args ? theme.fg("muted", ` · ${args}`) : ""}`;
}

/** Codemode 顶层运行占位：螺旋彗星标记 +「执行中」，不使用省略号。 */
export function codemodeRunningPlaceholder(now: number, theme: Theme): string {
	return `${sgr(PALETTE_WARN)}${spiralCometFrame(now)}${RESET_FG} ${theme.fg("text", "执行中")}`;
}

export const createCodemodePresentation: NonNullable<ToolPanelOptions["createPresentation"]> = () => {
	return (result, frame, theme, context) => {
		if (!frame.isPartial) return undefined;
		const calls = nestedCalls(result.details);
		if (!calls) return undefined;
		const hasRunning = calls.some((call) => call.status === "running");
		const body = new ToolBodyView(
			(now) => ({
				text: calls.map((call) => callLine(call, theme, now)).join("\n"),
				lineStyle: (line, _index, isTarget) => isTarget ? theme.fg("text", line) : line,
			}),
			theme,
			{
				target: toolTarget("codemode", context.args),
				running: true,
				expanded: frame.expanded,
				animated: hasRunning,
			},
		);
		return { body };
	};
};
