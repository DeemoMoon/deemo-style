/** 普通工具块的渲染生命周期。工具只提供目标、正文来源或展开外壳。 */
import type { Component } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { cleanText } from "./ansi.ts";
import { BlockHeaderView, layoutBlockHeader, type BlockHeaderParts } from "./block-header.ts";
import { clockText, getTimerState, MIN_EXEC_CLOCK_MS, touchClock, type BlockClock } from "./block-clock.ts";
import { HeaderBodyView, ToolBodyView } from "./panel-views.ts";
import { hiddenLinesHint, type RenderResultOptionsLike, type ToolRenderContextLike, type ToolResultLike } from "./pi-shapes.ts";
import { formatPanelDuration, resultOutput, setText } from "./text.ts";
import { countTextLines, takeTail } from "./text-preview.ts";
import { toolAccent, toolTarget, type ToolTarget } from "./tool-target.ts";

const LIVE_TAIL_CHARS = 8 * 1024;

/** 流式只清洗末尾 8 KB 字符，切点对齐换行/SGR。write 与工具 partial 共用。 */
export function cleanedTailText(raw: string): string {
	return cleanText(takeTail(raw, { limit: LIVE_TAIL_CHARS, unit: "chars", align: "sgr" })).replace(/\n+$/, "");
}

function liveOutputText(result: ToolResultLike): string {
	let tail = "";
	for (let i = result.content.length - 1; i >= 0; i--) {
		const part = result.content[i]!;
		if (part.type !== "text") continue;
		tail = tail === "" ? (part.text ?? "") : `${part.text ?? ""}\n${tail}`;
		if (tail.length >= LIVE_TAIL_CHARS * 2) break;
	}
	return tail === "" ? "" : cleanedTailText(tail);
}

export interface ToolPanelSpec {
	toolName: string;
	icon: string;
	label: string;
}

interface CallPreview {
	text: string;
	isError?: boolean;
}

interface PanelSource {
	preview(args: unknown, context: Pick<ToolRenderContextLike, "argsComplete" | "cwd" | "expanded" | "invalidate">): CallPreview | undefined;
	completed(result: ToolResultLike, args: unknown): string | undefined;
}

interface ToolPresentation {
	header?: BlockHeaderParts;
	body: Component;
}

type PresentResult = (result: ToolResultLike, frame: RenderResultOptionsLike, theme: Theme, context: ToolRenderContextLike) => ToolPresentation | undefined;

export interface ToolPanelOptions {
	target?: (args: unknown) => ToolTarget | undefined;
	emptyLabel?: string;
	/** 空行不占折叠窗口；展开时保留段落。 */
	skipEmptyLines?: boolean;
	/** 运行中尚无 partial/preview 时的单行占位（可含动画）；仅指定工具使用。 */
	runningPlaceholder?: (now: number, theme: Theme) => string;
	/** 只换展开外壳，目标和正文仍由同一个来源提供。 */
	expandedBox?: true;
	colorize?: (line: string) => string;
	/** 每个块独立的工具专属正文来源。普通工具直接使用结果文本。 */
	createSource?: () => PanelSource;
	/** 结构化显示数据的适配器；无法识别时交给同一块的文本窗口。 */
	createPresentation?: () => PresentResult;
}

interface ToolPanelState extends BlockClock {
	args?: unknown;
	source?: PanelSource;
	callOwnsBody?: boolean;
	partial?: string;
	partialRevision?: number;
	resultLines?: number;
	present?: PresentResult;
	presentation?: ToolPresentation;
}

function setPartial(state: ToolPanelState, text: string | undefined): void {
	if (state.partial === text) return;
	state.partial = text;
	state.partialRevision = (state.partialRevision ?? 0) + 1;
}

function duration(state: ToolPanelState, context: ToolRenderContextLike): string | undefined {
	const local = clockText(state);
	if (!context.isPartial && context.durationMs !== undefined && (
		local === undefined || (state.endedAt !== undefined && state.endedAt - (state.startedAt ?? state.endedAt) < MIN_EXEC_CLOCK_MS)
	)) return formatPanelDuration(context.durationMs);
	return local;
}

interface ToolPanelRenderer {
	renderShell: "self";
	renderCall(args: unknown, theme: Theme, context: ToolRenderContextLike): Component;
	renderResult(result: ToolResultLike, options: RenderResultOptionsLike, theme: Theme, context: ToolRenderContextLike): Component;
}

/**
 * Pi 先构造调用区，再交付同帧结果。运行时调用区持有窗口，即使没有 partial 也
 * 有目标/占位；结果区只写入同一份正文。结束后结果区接管，历史直接渲染仍有正文。
 */
export function createToolPanel(spec: ToolPanelSpec, options: ToolPanelOptions = {}): ToolPanelRenderer {
	const headerSpec = { icon: spec.icon, label: spec.label, accent: toolAccent(spec.toolName) };
	const targetOf = options.target ?? ((args: unknown) => toolTarget(spec.toolName, args));
	const bodyOptions = (target: ToolTarget | undefined, running: boolean, expanded: boolean) => ({
		target, running, expanded, expandedBox: options.expandedBox, skipEmptyLines: options.skipEmptyLines,
	});
	const stateOf = (context: ToolRenderContextLike): ToolPanelState => {
		const state = getTimerState(context) as ToolPanelState;
		if (options.createSource && state.source === undefined) state.source = options.createSource();
		if (options.createPresentation && state.present === undefined) state.present = options.createPresentation();
		return state;
	};

	return {
		renderShell: "self",
		renderCall(args, theme, context) {
			const state = stateOf(context);
			touchClock(state, context.isPartial);
			if (state.args !== args) {
				state.args = args;
				setPartial(state, undefined);
				state.presentation = undefined;
			}
			state.callOwnsBody = context.isPartial;
			const header = new BlockHeaderView(
				headerSpec,
				() => ({
					clock: duration(state, context),
					lines: state.presentation === undefined && state.resultLines ? `${state.resultLines} 行` : undefined,
					...state.presentation?.header,
				}),
				{ running: context.isPartial && state.endedAt === undefined, startedAt: state.startedAt, error: context.isError === true },
			);
			if (!state.callOwnsBody) return header;

			const preview = state.source?.preview(args, context);
			const placeholder = options.runningPlaceholder;
			const textBody = new ToolBodyView(
				(now) => {
					if (state.partial) return { text: state.partial, isError: context.isError };
					if (preview?.text.trim()) return { ...preview, colorize: options.colorize };
					if (placeholder) return {
						text: placeholder(now, theme),
						lineStyle: (line, _index, isTarget) => isTarget ? theme.fg("text", line) : line,
					};
					return { text: "执行中…" };
				},
				theme,
				{
					...bodyOptions(targetOf(args), true, context.expanded),
					animated: placeholder !== undefined && context.isPartial,
					version: () => state.partialRevision ?? 0,
				},
			);
			return new HeaderBodyView(header, state.present ? () => state.presentation?.body ?? textBody : textBody);
		},
		renderResult(result, frame, theme, context) {
			const state = stateOf(context);
			const args = context.args ?? state.args;
			state.presentation = state.present?.(result, frame, theme, context);
			if (frame.isPartial) {
				if (state.presentation) return state.callOwnsBody ? setText(context, "") : state.presentation.body;
				const output = frame.expanded ? resultOutput(result) : liveOutputText(result);
				const text = output.trim() === "" ? "" : output;
				setPartial(state, text);
				if (state.callOwnsBody) return setText(context, "");
				const target = targetOf(args);
				if (text === "" && target === undefined) return setText(context, "");
				return new ToolBodyView(
					() => ({ text, isError: context.isError }), theme, bodyOptions(target, true, frame.expanded),
				);
			}

			touchClock(state, false);
			state.callOwnsBody = false;
			setPartial(state, undefined);
			const presentation = state.presentation;
			if (presentation && !presentation.header?.action) return presentation.body;
			const source = context.isError ? undefined : state.source?.completed(result, args);
			const text = (source ?? resultOutput(result)).replace(/\n+$/u, "");
			state.resultLines = countTextLines(text);
			const empty = text.trim() === "";
			const label = options.emptyLabel ?? (context.isError ? "执行失败" : "(无输出)");
			const textBody = new ToolBodyView(() => ({
				text: empty ? label : text,
				isError: context.isError,
				muted: empty,
				colorize: options.colorize,
			}), theme, {
				...bodyOptions(targetOf(args), false, frame.expanded),
				hint: (hidden) => hiddenLinesHint(hidden, context.keyHint),
			});
			const structuredHeader = presentation?.header;
			if (!presentation || !structuredHeader) return textBody;
			return {
				render(width) {
					// 入口随宽度消失时，仍用原展开键访问文本；调整宽度即可恢复结构化视图。
					const layout = layoutBlockHeader(width, headerSpec, structuredHeader, { error: context.isError });
					return (layout.action ? presentation.body : textBody).render(width);
				},
				invalidate() {
					presentation.body.invalidate();
					textBody.invalidate();
				},
			};
		},
	};
}
