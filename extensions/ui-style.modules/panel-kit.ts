/**
 * 工具面板的工具集：计时、状态结算、标题/正文装配、结果区前置。
 *
 * 视图（怎么画）在 `panel-views.ts`，跟"哪个工具用什么面板"无关；这里是各面板
 * 工厂共用的装配逻辑，`panels.ts`（本地工具）与 `web-tool-panel.ts`（web 工具）
 * 都从这里取。
 */

import { type Component } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { PREVIEW_CONNECTOR_FIRST, UI_INDENT } from "./theme.ts";
import {
	setText,
	formatPanelDuration,
} from "./text.ts";
import {
	getTimerState,
	touchClock,
	clockText,
	MIN_EXEC_CLOCK_MS,
} from "./block-clock.ts";
import {
	countTextLines,
	takeTail,
} from "./text-preview.ts";
import type {
	TimerState,
} from "./block-clock.ts";
import { cleanText } from "./ansi.ts";
import type {
	RenderResultOptionsLike,
	ToolRenderContextLike,
	ToolResultLike,
	KeyHintFn,
} from "./pi-shapes.ts";
import { hiddenLinesHint } from "./pi-shapes.ts";
import { LiveTailView } from "./tail.ts";
import { toolTarget } from "./tool-target.ts";
import type { ToolTarget } from "./tool-target.ts";
import {
	HeaderBodyView,
	PanelHeaderView,
	type PanelHeaderSpec,
	type PanelState,
	type ResultView,
	previewView,
	LIVE_PANEL_LINES,
} from "./panel-views.ts";

/**
 * 实时窗口最多往前取多少字符做清洗。
 * 50KB 是 pi 送给模型的默认输出上限；这里只取尾部 8KB，避免每个 partial 都
 * 全量 cleanText。
 */
export const LIVE_TAIL_CHARS = 8 * 1024;

/**
 * 取文本尾部并清洗；切点要落在完整行/完整转义序列上。
 *
 * 直接 `raw.slice()` 后 cleanText 可能把 `\x1b[38;2;...m` 切成半截：
 * ESC 被清掉、剩下的 `[38;2;...` 会作为可见文本闪一帧。优先从下一个换行开始；
 * 单行超长时至少回退到完整的 SGR 序列起点。
 */
export function cleanedTailText(raw: string, limit: number): string {
	// C2：底层统一用 takeTail（字符模式 + SGR/换行对齐），这里只负责清洗与去尾换行。
	return cleanText(takeTail(raw, { limit, unit: "chars", align: "sgr" })).replace(/\n+$/, "");
}

/** partial 结果只取尾部一小段文本（省掉每次都对全量做 cleanText）。 */
export function liveOutputText(result: ToolResultLike): string {
	// 从 content 尾部倒序累加：只收够清洗余量的那一段（LIVE_TAIL_CHARS * 2），
	// 而不是对全量做 filter+map+join——大输出下每个 partial 帧全量 join 太贵。
	let tail = "";
	const parts = result.content;
	for (let i = parts.length - 1; i >= 0; i--) {
		const part = parts[i]!;
		if (part.type !== "text") continue;
		tail = tail === "" ? (part.text ?? "") : `${part.text ?? ""}\n${tail}`;
		if (tail.length >= LIVE_TAIL_CHARS * 2) break;
	}
	if (!tail) return "";
	return cleanedTailText(tail, LIVE_TAIL_CHARS);
}


/**
 * 面板 renderCall 的计时入口（各面板共用）。
 *
 * 两件事必须成对做，所以合成一个函数：① 用这一帧的 isPartial 打点（活跃 =
 * 块还没结束，含参数流式阶段）；② 返回一个“渲染时现算”的耗时取值函数交给
 * PanelHeaderView——执行中每次 render 都重新算，数字随 pi 已有的帧跳动，
 * 块本身不持有定时器。
 *
 * 口径与思考块、`!` 命令一致：从块出现（参数开始流式）算到结果返回。
 * 这样 read/write/edit 这类只跑几毫秒的工具也能看到过程中跳字，而不是
 * 结束时突然蹦出一个 "17ms"；结束后就地定格，不会从 "12.4s" 跳回去。
 * 代价是 write/edit 大文件时耗时会包含模型生成参数的时间。
 *
 * 历史回放时 pi 会先用 isPartial=true 构造一次（此刻 touchClock 会写入 startedAt），
 * 随后立刻置为结束态——本地时钟只跨 0~1ms；getDuration 对“一帧内跑完”优先用 pi
 * 持久化的 durationMs 兜底，不会显示假的 0ms。
 */
export function usePanelClock<T extends TimerState = TimerState>(
	context: ToolRenderContextLike,
): { state: T; getDuration: () => string | undefined } {
	const state = getTimerState(context) as T;
	touchClock(state, context.isPartial);
	return {
		state,
		getDuration: () => {
			const live = clockText(state);
			// 回放会话时 pi 会先用 isPartial=true 构造组件（此时我们开始计时），
			// 紧接着 updateResult 把它置为结束态——本地时钟只跨了 0~1ms。
			// 这种“一帧内跑完”不是真实耗时，优先使用 pi 持久化的 durationMs。
			if (
				!context.isPartial &&
				state.endedAt !== undefined &&
				state.endedAt - (state.startedAt ?? state.endedAt) < MIN_EXEC_CLOCK_MS &&
				context.durationMs !== undefined
			) {
				return formatPanelDuration(context.durationMs);
			}
			if (live !== undefined) return live;
			if (!context.isPartial && context.durationMs !== undefined) {
				return formatPanelDuration(context.durationMs);
			}
			return undefined;
		},
	};
}


/** args 引用变化时重置 state 上的一组字段（流式期间 pi 每次给新对象）。 */
export function resetOnArgsChange<S extends object>(state: S, args: unknown, fields: readonly (keyof S & string)[], refKey: keyof S & string): boolean {
	if ((state as Record<string, unknown>)[refKey] === args) return false;
	(state as Record<string, unknown>)[refKey] = args;
	for (const field of fields) (state as Record<string, unknown>)[field] = undefined;
	return true;
}



/** 面板渲染器的最小形状（各面板工厂的返回类型）。 */
export interface ToolPanelRenderer {
	renderShell: "self";
	renderCall(args: unknown, theme: Theme, context: ToolRenderContextLike): Component;
	renderResult(
		result: ToolResultLike,
		options: RenderResultOptionsLike,
		theme: Theme,
		context: ToolRenderContextLike,
	): Component;
}

/** `panelHeader` 的入参：六个位置参数改为具名对象，避免尾部漏传 `args` 静默丢目标。 */
export interface PanelHeaderOptions {
	spec: PanelHeaderSpec;
	context: ToolRenderContextLike;
	theme: Theme;
	getDuration: () => string | undefined;
	state: PanelState;
}

/**
 * 面板标题视图（各面板 renderCall 共用）：现算耗时 + 行数 + running 行；target 由结果正文窗口渲染。
 *
 * target 从这次调用的 `context.args` 现算（`tool-target.ts`）：路径 / 命令首行 / pattern，
 * 作为 `⎿` 内容窗口首部；web 的 query/URL 也进入同一个运行/结果窗口。
 */
export function panelHeader(options: PanelHeaderOptions): PanelHeaderView {
	const { spec, context, theme, getDuration, state } = options;
	return new PanelHeaderView({
		spec,
		getDuration,
		state,
		// 执行期间显示“执行中…”，所有面板一致。
		running: context.isPartial && context.executionStarted,
		theme,
		error: context.isError === true,
	});
}

/**
 * 运行中的共享内容窗口：调用区与结果区共用同一个状态和同一套尾窗。
 *
 * pi 每帧先渲染 renderCall、再渲染 renderResult；没有 partial result 的工具
 * （例如 edit）根本不会进入结果区。因此运行窗口不能只挂在 renderResult，
 * 否则调用区只剩标题。结果区收到 partial 后先把清洗文本存进 state，随后由
 * 同一帧容器渲染时的这个窗口读取，避免调用区与结果区同时画出两份窗口；无
 * partial result 时仍显示 target/执行中占位。
 */
export function panelRunningBody(
	args: unknown,
	spec: PanelHeaderSpec,
	theme: Theme,
	state: PanelState,
	options: {
		text?: string;
		target?: ToolTarget;
		colorize?: (line: string) => string;
		skipEmptyLines?: boolean;
	} = {},
): Component {
	const target = options.target ?? toolTarget(spec.toolName, args);
	const fallback = typeof options.text === "string" && options.text.trim() !== ""
		? options.text
		: "执行中…";
	state.liveOutput = true;
	state.callWindow = true;
	return new LiveTailView(
		{
			text: () => {
				const current = state.liveText ?? options.text;
				return typeof current === "string" && current.trim() !== "" ? current : fallback;
			},
			finished: () => false,
		},
		theme,
		{
			maxLines: LIVE_PANEL_LINES,
			cursor: true,
			unifiedWindow: true,
			target,
			colorize: options.colorize,
			skipEmptyLines: options.skipEmptyLines,
		},
	);
}

/**
 * 结果区通用前置：取出计时状态并“兜底定格”结束时间。
 *
 * renderResult 不一定经过 renderCall 的 touchClock，所以这里再 `endedAt ??= Date.now()`
 * 一次（幂等）。panelResultBody 与 webToolPanel 共用，避免各写一遍。
 */
export function settlePanelState(
	context: ToolRenderContextLike,
	options: RenderResultOptionsLike,
): PanelState {
	const state = getTimerState(context) as PanelState;
	if (!options.isPartial && state.startedAt !== undefined) state.endedAt ??= Date.now();
	return state;
}

/** 空结果占位行（失败→红 / 无内容→灰）。label 由调用方决定文案。 */
export function emptyResult(context: ToolRenderContextLike, theme: Theme, label: string): Component {
	return setText(
		context,
		UI_INDENT + PREVIEW_CONNECTOR_FIRST + theme.fg(context.isError ? "error" : "muted", label),
	);
}

/**
 * 各面板共用的结果区：
 *
 * - 展开（点击/ctrl+o）→ 完整内容（bash/grep 用 ⎿ 预览，ls 用圆角框）；
 * - 收起（默认）→ **统一内容窗口**（运行尾 4 个 visual rows，完成提示置顶 + 3 尾行），运行中带静态光标；
 * - 没有内容 → 一行占位（(无输出) / 执行失败）。
 */
export function panelResultBody(
	result: ToolResultLike,
	options: RenderResultOptionsLike,
	theme: Theme,
	context: ToolRenderContextLike,
	/** 完整正文；只在需要时调用（收起态不会再 split→join 白跑一趟）。 */
	sourceText: () => string,
	extra: {
		emptyLabel?: string;
		colorize?: (line: string) => string;
		keyHint?: KeyHintFn;
		/** 工具目标作为 `⎿` 内容首部，不再重复进标题。 */
		target?: ToolTarget;
		/** 空行不占统一窗口（web 结果正文）。 */
		skipEmptyLines?: boolean;
	} = {},
	view: ResultView = previewView,
): Component {
	const state = settlePanelState(context, options);
	// keyHint 走渲染上下文（用户自定义键位才显示得对）
	const hintOptions = { ...extra, keyHint: context.keyHint };

	// 完整正文只取一次；收起态直接用字符串，不再 split 成数组又 join 回来。
	const target = extra.target?.text.trim();
	const cleanBody = (body: string): string => body.replace(/\n+$/u, "");
	const fullText = options.isPartial ? undefined : cleanBody(sourceText());

	const emptyLabel = extra.emptyLabel ?? (context.isError ? "执行失败" : "(无输出)");
	if (options.expanded) {
		const body = fullText ?? cleanBody(sourceText());
		const displayBody = body.trim() === "" && target ? emptyLabel : body;
		const lines = displayBody === "" ? [] : displayBody.split("\n");
		state.resultLines = body === "" ? 0 : countTextLines(body);
		// 展开分支也把 target 交给同一个连接符视图，query/URL 与正文不分叉。
		return view(lines, true, context.isError, theme, hintOptions);
	}

	// 运行中：如果调用区已经创建共享窗口，结果区只更新同一个状态源，避免双画。
	// 直接调用 renderResult 的旧/回放路径没有 callWindow，仍保留自身窗口输出。
	const partialText = options.isPartial ? liveOutputText(result) : undefined;
	if (options.isPartial && state.callWindow) {
		state.liveText = partialText ?? "";
		state.liveOutput = true;
		return setText(context, "");
	}
	// 完成后：统一窗口定格显示提示 + 最后 3 个 visual rows。
	const text = options.isPartial ? (partialText ?? "") : (fullText ?? cleanBody(sourceText()));
	state.resultLines = text === "" ? 0 : countTextLines(text);
	if (!text.trim() && !target) {
		state.liveOutput = false;
		if (options.isPartial) return setText(context, "");
		return emptyResult(context, theme, emptyLabel);
	}
	// 有 target 时，即使结果为空也保留 target；完成态再把空态作为同一窗口的正文输入。
	const displayText = !text.trim() && target && !options.isPartial ? emptyLabel : text;
	state.liveOutput = true;
	return new LiveTailView(
		{ text: () => displayText, finished: () => !options.isPartial },
		theme,
		// 失败结果的正文整体转红：去掉背景色后，这是唯一还能一眼看出的错误信号。
		// 完成后有隐藏内容时打统一提示（提示在顶部，正文 3 个尾部 visual rows）；运行中不打。
		// （内容还在增长，一个跳动的行数每帧都会闪）。
		{
			maxLines: LIVE_PANEL_LINES,
			cursor: true,
			target: extra.target,
			colorize: context.isError ? (line) => theme.fg("error", line) : undefined,
			moreHint: options.isPartial ? undefined : (hidden: number) => hiddenLinesHint(hidden, context.keyHint),
			unifiedWindow: true,
			skipEmptyLines: extra.skipEmptyLines,
		},
	);
}

/** 所有面板共用的 renderCall：标题 + 现算耗时（running 时附“执行中”行）。 */
export function panelRenderCall(
	spec: PanelHeaderSpec,
): (args: unknown, theme: Theme, context: ToolRenderContextLike) => Component {
	return (args, theme, context) => {
		const { state, getDuration } = usePanelClock(context);
		const body = context.isPartial && !context.expanded
			? panelRunningBody(args, spec, theme, state)
			: undefined;
		const header = panelHeader({ spec, context, theme, getDuration, state });
		return body === undefined ? header : new HeaderBodyView(header, body);
	};
}

/**
 * “标题 + 结果视图”面板（bash / codemode / read / grep / find / powershell / ls）。
 * `view` 决定结果区长什么样：默认 ⎿ 折叠预览，ls 用圆角虚线框。
 */
