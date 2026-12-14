/**
 * web_search / web_fetch 的面板：标题 + 参数行（query / URL）+ 3 行结果窗口。
 *
 * 与本地工具面板（`panels.ts`）不同族：搜索结果是一份**按相关性排序的清单**、
 * 抓取的网页正文是"从头读起"，所以窗口取**头部**而不是尾部（尾窗只会露出碎片）。
 *
 * 工具集（计时/结算/标题/空态）在 `panel-kit.ts`，视图在 `panel-views.ts`。
 */

import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { UI_INDENT, contentWidthOf } from "./theme.ts";
import type { ThemeLike } from "./theme.ts";
import {
	resultOutput,
	setText,
} from "./text.ts";
import {
	connectorLines,
} from "./connector-text.ts";
import type {
	KeyHintFn,
	RenderResultOptionsLike,
	ToolRenderContextLike,
	ToolResultLike,
} from "./pi-shapes.ts";
import { hiddenLinesHint } from "./pi-shapes.ts";
import { CachedView, IndentedPreviewView, visualRowCount } from "./tail.ts";
import { HeaderBodyView } from "./panel-views.ts";
import {
	emptyResult,
	liveOutputText,
	panelHeader,
	settlePanelState,
	usePanelClock,
	type ToolPanelRenderer,
} from "./panel-kit.ts";
import type { PanelHeaderSpec, PanelState } from "./panel-views.ts";

/**
 * web_search 的结果窗口行数。
 *
 * 比其它工具多给一行：搜索结果是一份"清单"（标题 + URL + 元信息 + 摘要），
 * 3 行连第一条都看不完整；3 行刚好能看到「标题 + URL + 元信息」。
 */
const SEARCH_WINDOW_LINES = 3;

// ---- web_search / web_fetch：标题 + 参数行 + 4 行结果窗口 ----------------

/**
 * 标题下方的参数行：`⎿ query` / `⎿ URL`。
 *
 * 为什么不把 query 塞进标题：`site:… lang:… after:…` 这类语法能让 query 很长，
 * 塞标题会把耗时挤出屏幕；而单独一行跟单 agent 块的「标题 → ⎿ 任务」结构一致。
 */
export class ArgLineView extends CachedView {
	private readonly text: string;
	private readonly theme: ThemeLike;

	constructor(text: string, theme: ThemeLike) {
		super();
		this.text = text;
		this.theme = theme;
	}

	protected renderLines(width: number): string[] {
		return connectorLines(this.text, {
			width,
			indent: UI_INDENT,
			wrap: false,
			ellipsis: "…",
			contentWidth: contentWidthOf(width),
			style: (line) => this.theme.fg("text", line),
		});
	}
}

/**
 * web 工具结果的 3 行窗口。
 *
 * 与其它工具面板的尾窗（`LiveTailView`）差别：搜索结果是**按相关性排序的清单**、
 * 抓取的网页正文则是"从头读起"，**头部**才是要看的（尾窗只会露出末尾的碎片）。所以：
 *   - 运行中（有 partial 输出）→ 取尾部，滚动感与其它工具一致；
 *   - 完成后 → 取头部，先看到最相关的结果。
 * 高度恒定为 SEARCH_WINDOW_LINES：transcript 不抖、也不跳屏。
 * 段落空行一律压掉（见下方注释）：4 行本来就紧张，空行等于白占。
 */
export class SearchWindowView extends CachedView {
	private readonly sourceLines: readonly string[];
	/** 运行中取尾部（滚动），完成后取头部（相关性最高的在前）。 */
	private readonly tail: boolean;
	private readonly isError: boolean;
	private readonly theme: ThemeLike;
	/** 折叠提示的键位跟随用户的 keybindings.json。 */
	private readonly keyHint?: KeyHintFn;
	/** 全文可视行数（仅完成态用）：按 contentWidth 缓存，宽度不变就不重扫全文。 */
	private totalRowsCache: { contentWidth: number; rows: number } | undefined;

	constructor(
		sourceLines: readonly string[],
		tail: boolean,
		isError: boolean,
		theme: ThemeLike,
		keyHint?: KeyHintFn,
	) {
		super();
		this.sourceLines = sourceLines;
		this.tail = tail;
		this.isError = isError;
		this.theme = theme;
		this.keyHint = keyHint;
	}

	protected renderLines(width: number): string[] {
		const contentWidth = contentWidthOf(width);
		const style = this.isError
			? (line: string) => this.theme.fg("error", line)
			: (line: string) => this.theme.fg("text", line);

		// 只处理够一个窗口的量：
		//   - 完成态从头往后取（相关性最高的在前）；
		//   - 运行中**从尾往前**累积（每帧全量 wrap 几千行再截尾，是白烧 CPU）。
		// 空行不占窗口：抓取的正文开头常是「# 标题 / 空行 / 来源：… / 空行 / ## 小节」，
		// 3 行窗口里塞空行就等于白占。窗口是"预览"，不是原文排版。
		const rows: string[] = [];
		for (let index = 0; index < this.sourceLines.length; index++) {
			const line = this.sourceLines[this.tail ? this.sourceLines.length - 1 - index : index]!;
			if (line.trim() === "") continue;
			const wrapped = wrapTextWithAnsi(style(line), contentWidth);
			if (this.tail) rows.unshift(...wrapped);
			else rows.push(...wrapped);
			if (rows.length >= SEARCH_WINDOW_LINES) break;
		}
		const window = this.tail ? rows.slice(-SEARCH_WINDOW_LINES) : rows.slice(0, SEARCH_WINDOW_LINES);
		// 第二行起没有 `⎿`：查询词已经用过一个，再套一个会出现两层连接符。
		const lines = connectorLines(window, {
			width,
			indent: UI_INDENT,
			useFirst: false,
			wrap: false,
			contentWidth,
		});

		// 完成后还有隐藏内容 → 补一行统一提示（不占 3 行窗口的正文额度）。
		// 运行中不打：内容还在增长，一个跳动的数字每帧都会闪。
		if (!this.tail) {
			const visibleRows = window.length;
			const hidden = this.totalRows(contentWidth) - visibleRows;
			if (hidden > 0) {
				lines.push(
					...connectorLines(hiddenLinesHint(hidden, this.keyHint), {
						width,
						indent: UI_INDENT,
						useFirst: false,
						contentWidth,
						style: (line) => this.theme.fg("muted", line),
					}),
				);
			}
		}
		return lines;
	}

	/** 全文按当前宽度折行后的可视行数（源行固定，同一宽度只算一次）。 */
	private totalRows(contentWidth: number): number {
		if (this.totalRowsCache?.contentWidth === contentWidth) return this.totalRowsCache.rows;
		const rows = visualRowCount(
			this.sourceLines.filter((line) => line.trim() !== "").join("\n"),
			contentWidth,
		);
		this.totalRowsCache = { contentWidth, rows };
		return rows;
	}
}

/**
 * web_search：`图标 搜索 · ⏱ 1.2s · N 行` / `⎿ query` / 4 行结果窗口。
 *
 * 展开（点击 / ctrl+o）走和其它工具一样的 `⎿` 全量预览。
 */
export function webToolPanel(
	spec: PanelHeaderSpec,
	config: {
		/** 从工具参数里取哪一项显示在第二行（web_search → query，web_fetch → url）。 */
		argField: "query" | "url";
		/** 没内容时的占位文案（搜索是"无结果"，抓取是"无内容"）。 */
		emptyLabel: string;
		/** 失败时的标题文案（搜索失败 / 抓取失败）。 */
		failureLabel: string;
	},
): ToolPanelRenderer {
	return {
		renderShell: "self" as const,

		renderCall(args: unknown, theme: Theme, context: ToolRenderContextLike) {
			const { state, getDuration } = usePanelClock<PanelState>(context);
			const raw = (args as Record<string, unknown> | undefined)?.[config.argField];
			const arg = typeof raw === "string" ? raw.trim() : "";
			// 已经有参数了就别再打“执行中…”：标题在扫光、时钟在走，下面还有内容。
			if (arg !== "") state.liveOutput = true;
			// 目标留空：query / URL 走第二行的参数行（不进标题）。
			const header = panelHeader({ spec, context, theme, getDuration, state });
			return arg === "" ? header : new HeaderBodyView(header, new ArgLineView(arg, theme));
		},

		renderResult(
			result: ToolResultLike,
			options: RenderResultOptionsLike,
			theme: Theme,
			context: ToolRenderContextLike,
		) {
			const state = settlePanelState(context, options);

			const text = (options.isPartial ? liveOutputText(result) : resultOutput(result)).replace(/\n+$/u, "");
			// 只 split 一次：行数取 lines.length，展开/窗口都复用同一份 lines，
			// 不再“先 split 数行、再 split 一次喂视图”每帧白跑两趟 O(n)。
			const lines = text === "" ? [] : text.split("\n");
			state.resultLines = lines.length;

			if (text.trim() === "") {
				state.liveOutput = false;
				if (options.isPartial) return setText(context, "");
				const label = context.isError ? config.failureLabel : config.emptyLabel;
				return emptyResult(context, theme, label);
			}

			state.liveOutput = true;
			if (options.expanded) {
				return new IndentedPreviewView(lines, true, context.isError, theme, { keyHint: context.keyHint });
			}
			return new SearchWindowView(lines, options.isPartial, context.isError, theme, context.keyHint);
		},
	};
}

