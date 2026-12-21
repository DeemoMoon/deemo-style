/** 结构化工具块的共享状态层：状态行、节拍、标题摘要与结果入口由这里统一。 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { ANIMATION_TICK_MS, SAND_FLOW_FRAMES, sandFlowFrame } from "./motion.ts";
import type { ToolPanelOptions } from "./panel-kit.ts";
import { ToolBodyView } from "./panel-views.ts";
import type { RenderResultOptionsLike, ToolRenderContextLike, ToolResultLike } from "./pi-shapes.ts";
import { canOpenResultOverlay, showResultOverlay } from "./result-overlay.ts";
import { formatPanelDuration } from "./text.ts";
import { oneLine } from "./text-preview.ts";
import {
	contentWidthOf, ICON_CLOCK, PALETTE_BAD, PALETTE_OK, PALETTE_SEARCH_INACTIVE,
	PALETTE_TOOL_REGISTERED, RESET_FG, sgr, type Rgb,
} from "./theme.ts";

export type StatusTone = "pending" | "running" | "completed" | "failed" | "skipped" | "cancelled";

const STATUS_STYLE: Record<StatusTone, { mark: string; color: Rgb }> = {
	pending: { mark: SAND_FLOW_FRAMES[0]!, color: PALETTE_TOOL_REGISTERED },
	running: { mark: "⠋", color: PALETTE_TOOL_REGISTERED },
	completed: { mark: "✔", color: PALETTE_OK },
	failed: { mark: "✘", color: PALETTE_BAD },
	skipped: { mark: "↷", color: PALETTE_SEARCH_INACTIVE },
	cancelled: { mark: "⊗", color: PALETTE_SEARCH_INACTIVE },
};
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export interface StatusItem {
	key: string;
	label: string;
	tone: StatusTone;
	statusText: string;
	/** 已知耗时；运行中若带 observedAt，视图会按当前帧推进显示。 */
	elapsedMs?: number;
	observedAt?: number;
	/** 状态词之后的补充信息，按单行展示。 */
	detail?: string;
}

export interface StatusDiagnostic {
	text: string;
	tone?: "muted" | "error";
}

export interface StatusViewOptions {
	theme: Theme;
	expanded: boolean;
	running: boolean;
	/** 状态行之前的首行（例如搜索查询词）。 */
	intro?: string;
	items: readonly StatusItem[];
	diagnostics?: readonly StatusDiagnostic[];
	labelMaxWidth?: number;
	labelReserve?: number;
}

function statusRows(options: StatusViewOptions, now: number, width: number): string[] {
	const { theme, expanded, intro, items, diagnostics } = options;
	const spinning = options.running && items.some((item) => item.tone === "running");
	const names = items.map((item) => oneLine(item.label) || oneLine(item.key));
	const widest = names.reduce((max, name) => Math.max(max, visibleWidth(name)), 0);
	const contentWidth = contentWidthOf(width);
	const labelWidth = Math.max(1, Math.min(options.labelMaxWidth ?? 14, contentWidth - (options.labelReserve ?? 10), widest));
	const rows = [
		...(intro === undefined ? [] : [theme.fg("text", oneLine(intro))]),
		...items.map((item, index) => {
			const style = STATUS_STYLE[item.tone];
			const frame = item.tone === "pending" && options.running
				? sandFlowFrame(now)
				: spinning && item.tone === "running"
					? SPINNER[Math.floor(now / ANIMATION_TICK_MS) % SPINNER.length]
					: style.mark;
			const name = truncateToWidth(names[index]!, labelWidth, "…");
			const elapsed = item.elapsedMs === undefined ? undefined
				: item.elapsedMs + (item.observedAt === undefined ? 0 : Math.max(0, now - item.observedAt));
			const time = elapsed === undefined ? "" : ` · ${ICON_CLOCK} ${formatPanelDuration(elapsed)}`;
			const detail = item.detail === undefined ? "" : ` · ${oneLine(item.detail)}`;
			return `${sgr(style.color)}${frame}${RESET_FG} ${name}${" ".repeat(labelWidth - visibleWidth(name))}  ${sgr(style.color)}${oneLine(item.statusText)}${RESET_FG}${time}${detail}`;
		}),
	];
	if (!expanded || !diagnostics?.length) return rows;
	for (const diagnostic of diagnostics) {
		const style = diagnostic.tone === "error"
			? (line: string) => theme.fg("error", line)
			: (line: string) => theme.fg("muted", line);
		rows.push(...wrapTextWithAnsi(style(oneLine(diagnostic.text)), contentWidth));
	}
	return rows;
}

export interface StatusResultPayload {
	hasResults: boolean;
	title: string;
	body: string;
}

export interface StatusPresentationInput {
	status: "running" | "completed" | "failed" | "cancelled";
	elapsedMs: number;
	body: Omit<StatusViewOptions, "theme" | "expanded" | "running">;
	summary?: { text: string; compact?: string };
	result?: StatusResultPayload;
}

export type StatusReader = (
	result: ToolResultLike,
	frame: RenderResultOptionsLike,
	theme: Theme,
	context: ToolRenderContextLike,
) => StatusPresentationInput | undefined;

/**
 * 把“总状态 + 逐项状态行 + 可选最终结果”适配到普通工具块生命周期。
 * 状态行仍走 ToolBodyView 的连接符/缓存，只启用预格式化行模式；
 * 每个块独立持有顺序/节拍状态与弹窗失败标记，阅读器只解释自己的数据。
 */
export function createStatusPresentation(makeReader: () => StatusReader): NonNullable<ToolPanelOptions["createPresentation"]> {
	return () => {
		const reader = makeReader();
		let overlayFailed = false;
		return (result, frame, theme, context) => {
			const input = reader(result, frame, theme, context);
			if (!input || (input.status === "running") !== frame.isPartial) return undefined;
			const viewOptions: StatusViewOptions = {
				theme, expanded: frame.expanded, running: input.status === "running",
				intro: input.body.intro, items: input.body.items, diagnostics: input.body.diagnostics,
				labelMaxWidth: input.body.labelMaxWidth, labelReserve: input.body.labelReserve,
			};
			const body = new ToolBodyView(
				(now, width) => ({ text: statusRows(viewOptions, now, width).join("\n") }),
				theme,
				{
					running: false,
					expanded: true,
					preformatted: true,
					animated: viewOptions.running && viewOptions.items.some((item) => item.tone === "running" || item.tone === "pending"),
				},
			);
			if (input.status === "running") return { body };
			const payload = input.result;
			if (payload?.hasResults && (overlayFailed || !canOpenResultOverlay())) return undefined;
			const action = payload?.hasResults ? {
				text: "[查看结果 ↗]",
				compact: "↗",
				open() {
					void showResultOverlay({ title: payload.title, body: payload.body })
						.catch(() => { overlayFailed = true; context.invalidate(); });
				},
			} : undefined;
			return { header: { clock: formatPanelDuration(input.elapsedMs), summary: input.summary, action }, body };
		};
	};
}
