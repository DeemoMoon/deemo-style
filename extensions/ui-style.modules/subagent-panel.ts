/**
 * 单子代理面板：新版 subagent 扩展只公开一个角色 + 一个任务。
 * 复用现有标题/黄色任务/统一正文窗口/底行/只读结论弹窗，不再支持并行或链式。
 */

import type {
	Component,
	TuiMouseEvent,
	TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { RESET_FG, contentWidthOf, sgr } from "./theme.ts";
import type { ThemeLike } from "./theme.ts";
import { resultOutput } from "./text.ts";
import { clockText, getTimerState, touchClock } from "./block-clock.ts";
import type { BlockClock } from "./block-clock.ts";
import type {
	RenderResultOptionsLike,
	ToolRenderContextLike,
	ToolResultLike,
} from "./pi-shapes.ts";
import { textVersion } from "./content-version.ts";
import { CachedView } from "./tail.ts";
import { connectorLines } from "./connector-text.ts";
import { showChildResultOverlay } from "./subagent-result-overlay.ts";
import { footerLine, subagentWindowLines, taskLines } from "./subagent-block.ts";
import {
	candidateLine,
	isSubagentDetails,
	isSubagentProgress,
	layoutSubagentTitle,
	progressMark,
	progressRows,
	RESULT_CONCLUSION_LINES,
	resultMark,
	resultText,
	roleFromArgs,
	subagentFooterText,
	subagentTitleData,
	taskFromArgs,
	type StatusMark,
	type SubagentProgressLike,
	type SubagentResultLike,
	type SubagentTitleData,
} from "./subagent-data.ts";

interface SubagentPanelState extends BlockClock {
	/** 最近一次由 renderResult 观测到的标题状态标记。 */
	mark?: StatusMark;
	/** 本地鼠标切换的展开态；宿主 Ctrl+O / setExpanded 变化时由 effectiveExpanded 收敛回来。 */
	expanded?: boolean;
	lastHostExpanded?: boolean;
	/** 有终态结果时标题提供「查看结果」弹窗入口；运行时清空。 */
	result?: SubagentResultLike;
	/** 调用参数是否带 task；renderResult 缺少 args 时用它决定首行连接符。 */
	hasTask?: boolean;
}

function effectiveExpanded(state: SubagentPanelState, hostExpanded: boolean): boolean {
	if (state.lastHostExpanded !== hostExpanded) {
		state.lastHostExpanded = hostExpanded;
		state.expanded = hostExpanded;
	}
	return state.expanded ?? hostExpanded;
}

function toggleLocalExpanded(state: SubagentPanelState, context: ToolRenderContextLike): void {
	state.expanded = !effectiveExpanded(state, context.expanded);
	context.invalidate();
}

function openResultFor(state: SubagentPanelState): void {
	const result = state.result;
	if (result) void showChildResultOverlay(result, clockText(state)).catch(() => {});
}

/** 只响应鼠标抬起合成的 click：press 放行让宿主合成一次 click，避免一次点击处理两次。 */
function isLeftClick(event: TuiMouseEvent): boolean {
	return event.type === "click" && event.button === "left";
}

/** 文本回退视图：沿用块缩进与连接符；无 task 时首行拿 `⎿`。 */
class LineView extends CachedView {
	private readonly content: () => string;
	private readonly useFirst: boolean;

	constructor(content: () => string, useFirst: boolean) {
		super();
		this.content = content;
		this.useFirst = useFirst;
	}

	protected override cacheKey(): string {
		return `${this.useFirst ? 1 : 0}\u0000${this.content()}`;
	}

	protected renderLines(width: number): string[] {
		const text = this.content();
		if (text === "") return [];
		return connectorLines(text, { width, useFirst: this.useFirst, wrap: false });
	}
}

/**
 * 调用区标题 + 暗黄任务行（默认 2 行窗口，展开看全文）。
 * 有终态结果时标题末尾画 `查看结果` 入口：点入口开只读弹窗，点其它位置就地切换展开。
 */
class HeaderView extends CachedView {
	private readonly title: (now: number) => SubagentTitleData;
	private readonly task: () => string | undefined;
	private readonly options: {
		expanded: () => boolean;
		showResult: () => boolean;
		openResult: () => void;
		toggleExpand: () => void;
		keyHint?: (key: string, fallback: string) => string;
	};
	private currentTitle?: SubagentTitleData;
	private currentTask?: string;
	private currentExpanded = false;
	private currentShowResult = false;
	private actionRange?: { start: number; end: number; width: number };

	constructor(
		title: (now: number) => SubagentTitleData,
		task: () => string | undefined,
		options: HeaderView["options"],
	) {
		super();
		this.title = title;
		this.task = task;
		this.options = options;
	}

	protected override cacheKey(now: number): string {
		const title = this.title(now);
		this.currentTitle = title;
		this.currentTask = this.task();
		this.currentExpanded = this.options.expanded();
		this.currentShowResult = this.options.showResult();
		return [
			title.cacheKey,
			this.currentTask ?? "",
			this.currentExpanded ? 1 : 0,
			this.currentShowResult ? 1 : 0,
		].join("\u0000");
	}

	protected renderLines(width: number): string[] {
		this.actionRange = undefined;
		const title = this.currentTitle;
		if (!title) return [];
		const layout = layoutSubagentTitle(title, { width, showResult: this.currentShowResult });
		if (layout.actionRange) this.actionRange = { ...layout.actionRange, width };
		const head = layout.line;
		const task = this.currentTask;
		return task === undefined
			? [head]
			: [head, ...taskLines(task, width, { expanded: this.currentExpanded, keyHint: this.options.keyHint })];
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (!isLeftClick(event)) return undefined;
		const range = this.actionRange;
		if (range && event.width === range.width && event.y === 0 && event.x >= range.start && event.x < range.end) {
			this.options.openResult();
			return { handled: true };
		}
		this.options.toggleExpand();
		return { handled: true };
	}
}

/** 运行中正文：阶段 / 当前操作 / 最近操作 + 底行；任务由调用区负责。点击切换任务展开。 */
class RunningView extends CachedView {
	private readonly progress: SubagentProgressLike;
	private readonly theme: ThemeLike;
	private readonly onToggle: () => void;
	private readonly useFirst: boolean;

	constructor(progress: SubagentProgressLike, theme: ThemeLike, onToggle: () => void, useFirst: boolean) {
		super();
		this.progress = progress;
		this.theme = theme;
		this.onToggle = onToggle;
		this.useFirst = useFirst;
	}

	protected override cacheKey(now: number): string {
		return `${this.tick(now)}\u0000${this.useFirst ? 1 : 0}\u0000${JSON.stringify(this.progress)}`;
	}

	protected renderLines(width: number): string[] {
		const contentWidth = contentWidthOf(width);
		const rows = progressRows(this.progress, this.renderNow, contentWidth).map((row) =>
			`${sgr(row.color)}${row.mark}${RESET_FG} ${this.theme.fg("text", row.text)}`,
		);
		const lines = connectorLines(rows, { width, contentWidth, useFirst: this.useFirst, wrap: false });
		const footer = subagentFooterText(this.progress.usage, this.progress.model, this.progress.thinkingLevel, false, contentWidth);
		if (footer) lines.push(footerLine(footer));
		return lines;
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (!isLeftClick(event)) return undefined;
		this.onToggle();
		return { handled: true };
	}
}

/** 完成态正文：候选/工作区信息 + 结论窗口 + 底行；点标题「查看结果」入口开弹窗，点其它位置就地切换展开。 */
class ResultView extends CachedView {
	private readonly result: SubagentResultLike;
	private readonly state: SubagentPanelState;
	private readonly theme: ThemeLike;
	private readonly expanded: boolean;
	private readonly body: string;
	private readonly bodyVersion: number;
	private readonly onToggle: () => void;
	private readonly useFirst: boolean;

	constructor(
		result: SubagentResultLike,
		state: SubagentPanelState,
		theme: ThemeLike,
		expanded: boolean,
		onToggle: () => void,
		useFirst: boolean,
	) {
		super();
		this.result = result;
		this.state = state;
		this.theme = theme;
		this.expanded = expanded;
		this.onToggle = onToggle;
		this.useFirst = useFirst;
		this.body = resultText(result);
		this.bodyVersion = textVersion(this.body);
	}

	protected override cacheKey(): string {
		return [
			this.expanded ? 1 : 0,
			this.useFirst ? 1 : 0,
			this.bodyVersion,
			this.result.role,
			this.result.status,
			this.result.model ?? "",
			this.result.thinkingLevel ?? "",
			this.result.worktree ?? "",
			this.result.candidate ? `${this.result.candidate.commit}\u0000${this.result.candidate.base}\u0000${this.result.candidate.worktree}` : "",
			JSON.stringify(this.result.usage ?? null),
		].join("\u0000");
	}

	protected renderLines(width: number): string[] {
		const theme = this.theme;
		const lines: string[] = [];
		let firstPending = this.useFirst;
		const takeFirst = (): boolean => {
			if (!firstPending) return false;
			firstPending = false;
			return true;
		};
		if (this.result.candidate) {
			lines.push(...connectorLines(candidateLine(this.result.candidate, this.expanded), {
				width, useFirst: takeFirst(), style: (line) => theme.fg("text", line),
			}));
		}
		const worktree = this.result.worktree ?? this.result.candidate?.worktree;
		if (this.expanded && worktree) {
			lines.push(...connectorLines(`Worktree ${worktree}`, {
				width, useFirst: takeFirst(), style: (line) => theme.fg("muted", line),
			}));
		}
		lines.push(...subagentWindowLines({
			body: this.body,
			width,
			theme,
			running: false,
			expanded: this.expanded,
			previewRows: RESULT_CONCLUSION_LINES,
			direction: "head",
			bodyStyle: this.result.status === "completed"
				? (line) => theme.fg("text", line)
				: this.result.status === "cancelled"
					? (line) => theme.fg("muted", line)
					: (line) => theme.fg("error", line),
			useFirst: takeFirst(),
		}));
		const contentWidth = contentWidthOf(width);
		const footer = subagentFooterText(this.result.usage, this.result.model, this.result.thinkingLevel, this.expanded, contentWidth);
		if (footer) lines.push(footerLine(footer));
		return lines;
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (!isLeftClick(event)) return undefined;
		this.onToggle();
		return { handled: true };
	}
}

/** 注册单子代理渲染器；其它工具交还 Pi。 */
export function subagentPanel(): {
	renderShell: "self";
	renderCall(args: unknown, theme: Theme, context: ToolRenderContextLike): Component;
	renderResult(
		result: ToolResultLike,
		options: RenderResultOptionsLike,
		theme: Theme,
		context: ToolRenderContextLike,
	): Component;
} {
	return {
		renderShell: "self" as const,

		renderCall(args: unknown, theme: Theme, context: ToolRenderContextLike): Component {
			const state = getTimerState(context) as SubagentPanelState;
			touchClock(state, context.isPartial);
			const role = roleFromArgs(args);
			const task = taskFromArgs(args);
			state.hasTask = task !== undefined;
			return new HeaderView(
				(now) => {
					const mark = state.mark ?? { kind: context.isPartial ? "running" : "ok" };
					return subagentTitleData(role, mark, state, mark.kind === "running", now);
				},
				() => task,
				{
					expanded: () => effectiveExpanded(state, context.expanded),
					showResult: () => state.result !== undefined,
					openResult: () => openResultFor(state),
					toggleExpand: () => toggleLocalExpanded(state, context),
					...(context.keyHint ? { keyHint: context.keyHint } : {}),
				},
			);
		},

		renderResult(
			result: ToolResultLike,
			options: RenderResultOptionsLike,
			theme: Theme,
			context: ToolRenderContextLike,
		): Component {
			const state = getTimerState(context) as SubagentPanelState;
			touchClock(state, options.isPartial);
			const hasTask = context.args !== undefined
				? taskFromArgs(context.args) !== undefined
				: state.hasTask === true;
			state.hasTask = hasTask;
			const details = isSubagentDetails(result.details) ? result.details : undefined;
			if (!details) {
				state.result = undefined;
				if (options.isPartial) {
					state.mark = { kind: "running" };
					return new LineView(() => "", !hasTask);
				}
				state.mark = { kind: context.isError ? "fail" : "ok" };
				return new LineView(() => resultOutput(result) || "(无输出)", !hasTask);
			}
			if (isSubagentProgress(details)) {
				state.mark = progressMark(details);
				state.result = undefined;
				return new RunningView(details, theme, () => toggleLocalExpanded(state, context), !hasTask);
			}
			state.mark = resultMark(details);
			state.result = details;
			return new ResultView(
				details,
				state,
				theme,
				effectiveExpanded(state, context.expanded),
				() => toggleLocalExpanded(state, context),
				!hasTask,
			);
		},
	};
}

/** 注册 subagent 面板渲染器（只有 subagent 命中，其余交还 pi）。 */
export function registerSubagentPanel(pi: ExtensionAPI): void {
	if (typeof pi.registerToolRenderer !== "function") return;
	pi.registerToolRenderer((toolName, next) => {
		if (toolName !== "subagent") return next();
		return subagentPanel();
	});
}
