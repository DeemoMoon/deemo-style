/** Pi `CodemodeToolDetails` 的运行进度适配器；工具块生命周期与正文窗口仍由共享层处理。 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { ToolPanelOptions } from "./panel-kit.ts";
import { isRecord } from "./pi-shapes.ts";
import { ToolBodyView } from "./panel-views.ts";
import {
	PALETTE_BAD, PALETTE_MUTED, PALETTE_OK, PALETTE_WARN, RESET_FG, sgr,
} from "./theme.ts";
import { oneLine } from "./text-preview.ts";
import { toolDisplayName, toolTarget } from "./tool-target.ts";

const CALL_STATUS = {
	running: { mark: "…", color: PALETTE_WARN },
	ok: { mark: "✓", color: PALETTE_OK },
	error: { mark: "✗", color: PALETTE_BAD },
	cancelled: { mark: "⊘", color: PALETTE_MUTED },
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

function callLine(call: NestedCall, theme: Theme): string {
	const { mark, color } = CALL_STATUS[call.status];
	const name = oneLine(toolDisplayName(call.name));
	const args = oneLine(call.args);
	return `${sgr(color)}${mark}${RESET_FG} ${theme.fg("text", name)}${args ? theme.fg("muted", ` · ${args}`) : ""}`;
}

export const createCodemodePresentation: NonNullable<ToolPanelOptions["createPresentation"]> = () => {
	return (result, frame, theme, context) => {
		if (!frame.isPartial) return undefined;
		const calls = nestedCalls(result.details);
		if (!calls) return undefined;
		const text = calls.map((call) => callLine(call, theme)).join("\n");
		const body = new ToolBodyView(
			() => ({
				text,
				lineStyle: (line, _index, isTarget) => isTarget ? theme.fg("text", line) : line,
			}),
			theme,
			{
				target: toolTarget("codemode", context.args),
				running: true,
				expanded: frame.expanded,
			},
		);
		return { body };
	};
};
