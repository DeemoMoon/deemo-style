/**
 * 单子代理面板：新版 subagent 扩展只公开一个角色 + 一个任务。
 * 复用现有标题/黄色任务/统一正文窗口/底行/只读结论弹窗，不再支持并行或链式。
 */

import {
	truncateToWidth,
	type Component,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { RESET_FG, sgr } from "./theme.ts";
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
	progressMark,
	progressRows,
	RESULT_CONCLUSION_LINES,
	resultMark,
	resultText,
	roleFromArgs,
	subagentFooterText,
	subagentTitle,
	taskFromArgs,
	type StatusMark,
	type SubagentProgressLike,
	type SubagentResultLike,
} from "./subagent-data.ts";

interface SubagentPanelState extends BlockClock {
	/** 最近一次由 renderResult 观测到的标题状态标记。 */
	mark?: StatusMark;
}

/** 单行视图：按宽度截断，用于无 details 的文本回退。 */
class LineView extends CachedView {
	private readonly content: () => string;

	constructor(content: () => string) {
		super();
		this.content = content;
	}

	protected override cacheKey(): string {
		return this.content();
	}

	protected renderLines(width: number): string[] {
		return [truncateToWidth(this.content(), Math.max(1, width), "…")];
	}
}

/** 调用区标题 + 完整黄色任务行；标题状态从 renderResult 缓存的 state 惰性读取。 */
class HeaderView extends CachedView {
	private readonly title: (now: number, width?: number) => string;
	private readonly task: () => string | undefined;

	constructor(title: (now: number, width?: number) => string, task: () => string | undefined) {
		super();
		this.title = title;
		this.task = task;
	}

	protected override cacheKey(now: number): string {
		return `${this.title(now)}\u0000${this.task() ?? ""}`;
	}

	protected renderLines(width: number): string[] {
		const lines = [truncateToWidth(this.title(this.renderNow, width), Math.max(1, width), "…")];
		const task = this.task();
		return task === undefined ? lines : [...lines, ...taskLines(task, width)];
	}
}

/** 运行中正文：阶段 / 当前操作 / 最近操作 + 底行；任务由调用区负责。 */
class RunningView extends CachedView {
	private readonly progress: SubagentProgressLike;
	private readonly theme: ThemeLike;

	constructor(progress: SubagentProgressLike, theme: ThemeLike) {
		super();
		this.progress = progress;
		this.theme = theme;
	}

	protected override cacheKey(now: number): string {
		return `${this.tick(now)}\u0000${JSON.stringify(this.progress)}`;
	}

	protected renderLines(width: number): string[] {
		const rows = progressRows(this.progress, this.renderNow).map((row) =>
			`${sgr(row.color)}${row.mark}${RESET_FG} ${this.theme.fg("text", row.text)}`,
		);
		const lines = connectorLines(rows, { width, useFirst: false, wrap: false });
		const footer = subagentFooterText(this.progress.usage, this.progress.model, this.progress.thinkingLevel);
		if (footer) lines.push(footerLine(footer));
		return lines;
	}
}

/** 完成态正文：候选/工作区信息 + 结论窗口 + 底行；点击整块打开只读结论弹窗。 */
class ResultView extends CachedView {
	private readonly result: SubagentResultLike;
	private readonly state: SubagentPanelState;
	private readonly theme: ThemeLike;
	private readonly expanded: boolean;
	private readonly body: string;
	private readonly bodyVersion: number;

	constructor(result: SubagentResultLike, state: SubagentPanelState, theme: ThemeLike, expanded: boolean) {
		super();
		this.result = result;
		this.state = state;
		this.theme = theme;
		this.expanded = expanded;
		this.body = resultText(result);
		this.bodyVersion = textVersion(this.body);
	}

	protected override cacheKey(): string {
		return [
			this.expanded ? 1 : 0,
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
		if (this.result.candidate) {
			lines.push(...connectorLines(candidateLine(this.result.candidate, this.expanded), {
				width, useFirst: false, style: (line) => theme.fg("text", line),
			}));
		}
		const worktree = this.result.worktree ?? this.result.candidate?.worktree;
		if (this.expanded && worktree) {
			lines.push(...connectorLines(`Worktree ${worktree}`, {
				width, useFirst: false, style: (line) => theme.fg("muted", line),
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
			useFirst: false,
		}));
		const footer = subagentFooterText(this.result.usage, this.result.model, this.result.thinkingLevel, this.expanded);
		if (footer) lines.push(footerLine(footer));
		return lines;
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.type === "wheel") return undefined;
		if (event.type !== "press" || event.button !== "left") return undefined;
		void showChildResultOverlay(this.result, clockText(this.state)).catch(() => {});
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
			return new HeaderView(
				(now, width) => {
					const mark = state.mark ?? { kind: context.isPartial ? "running" : "ok" };
					return subagentTitle(role, mark, state, mark.kind === "running", now, width);
				},
				() => task,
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
			const details = isSubagentDetails(result.details) ? result.details : undefined;
			if (!details) {
				if (options.isPartial) {
					state.mark = { kind: "running" };
					return new LineView(() => "");
				}
				state.mark = { kind: context.isError ? "fail" : "ok" };
				return new LineView(() => resultOutput(result) || "(无输出)");
			}
			if (isSubagentProgress(details)) {
				state.mark = progressMark(details);
				return new RunningView(details, theme);
			}
			state.mark = resultMark(details);
			return new ResultView(details, state, theme, options.expanded);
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
