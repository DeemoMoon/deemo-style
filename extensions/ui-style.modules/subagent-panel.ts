/**
 * 十五、子代理面板（subagent 工具：single / parallel / chain）
 *
 * subagent 是 pi 自带扩展注册的工具，默认渲染是「✓✗⏳ + ─── Step ─── 分隔线」
 * 那套；这里把它收进本扩展的统一视觉：Nerd Font 图标 + 着色标题 + ⎿ 连接的
 * 滚动窗口 + BlockClock 计时，与工具面板 / 思考块 / `!` 命令同列同风格。
 *
 * 纯函数与数据形状在 `subagent-data.ts`（可单测，不依赖组件）。
 *
 * 三个渲染槽位各管一段（pi 里 call 区与 result 区是两个独立子组件，两边都画
 * 标题就会出现两份，所以分工必须清楚）：
 *
 *   renderCall —— 参数流式期间还没有 details，只出标题骨架。
 *
 *   renderResult + isPartial —— 「运行中块」，数据来自 onUpdate 推的 partial
 *   result。**只有这个分支能拿到 details**（renderCall 的 context 里没有）。
 *
 *     单个：**不做两级结构**，一个标题 + 滚动内容 + 底行就够了：
 *       \uF4BE 子代理 · scout · ⏱ 8.2s
 *         ⎿  在 /home/... 列出所有 .ts 文件...
 *             → ls
 *             → bash
 *             18.4k · 1.3k · claude-sonnet-4 · high · 45.5%
 *
 *     并行 / 链式：多个子代理必须分组，每个一块（标题 + 4 行 + 底行）：
 *       \uEE0D 子代理 · 并行 · 8 个任务 · ⏱ 总耗时
 *         ⎿  \uF4BE ✓ reviewer · ⏱ 3.1s
 *         ⎿  ...
 *            底行
 *         ⎿  \uF4BE ⏳ worker · ⏱ 2.4s
 *         ...
 *
 *   renderResult + !isPartial —— 「折叠摘要」：
 *     单个：\uF4BE ✓ 名称 [状态] + 错误行 + 最后 10 项（text 只取前 3 行）
 *           + （{键位} 展开） + 底行
 *     并行：状态行（2/4 完成, 1 运行, 1 待处理）+ 每个任务 ─── 名称 ✓ + 5 项 + Total
 *     链式：同上，任务行带 Step 编号
 */

import {
	truncateToWidth,
	visibleWidth,
	type Component,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import {
	BOLD_OFF,
	BOLD_ON,
	PALETTE_BAD,
	PALETTE_MUTED,
	PALETTE_OK,
	PALETTE_WARN,
	PREVIEW_CONNECTOR_REST,
	RESET_FG,
	sgr,
	UI_INDENT,
} from "./theme.ts";
import type {
	Rgb,
	ThemeLike,
} from "./theme.ts";
import {
	formatTokens,
	resultOutput,
} from "./text.ts";
import {
	clockText,
	getTimerState,
	touchClock,
} from "./block-clock.ts";
import type {
	RenderResultOptionsLike,
	ToolRenderContextLike,
	ToolResultLike,
} from "./pi-shapes.ts";
import { textVersion } from "./content-version.ts";
import { CachedView } from "./tail.ts";
import { HeaderBodyView } from "./panel-views.ts";
import { hitRateText } from "./context-bar.ts";
import { captureOverlayUi, showChildResultOverlay } from "./subagent-result-overlay.ts";
import { SIGNATURE_TICK_FAST_MS } from "./motion.ts";
import { expandKey } from "./pi-shapes.ts";
import {
	cacheHitRate,
	childActivityText,
	childCacheSignature,
	childFooterText,
	childKey,
	childStateSignature,
	isChildActive,
	statusMark,
	totalUsage,
	titleFromArgs,
} from "./subagent-data.ts";
import type {
	SubagentChildLike,
	SubagentDetailsLike,
	SubagentPanelState,
} from "./subagent-data.ts";

// 数据层与块组件保持直接依赖：数据调用方 import "./subagent-data.ts"，块组件调用方
// import "./subagent-block.ts"；本模块只负责组装子代理面板并注册自己的入口。

import {
	AgentBlockView,
	BLANK_CONNECTOR,
	CHILD_NEST,
	childClock,
	footerLine,
	subagentWindowLines,
	taskLines,
} from "./subagent-block.ts";

/**
 * 进度点：只有两种字形，靠颜色区分四种状态。
 *
 *   未完成：`○`（空心）—— 未开始=灰、执行中=黄
 *   已完成：`●`（实心）—— 成功=绿、失败=红
 *
 * 为什么不用 `◑`（半实心）表示执行中：它是"半填充"的另一种笔画结构，视觉比
 * `●`/`○` 更粗更大（用户直接反馈"◑ 比 ○ 和 ● 大"）。只用同一套圆形的空/实两态，
 * 四个状态的字重就完全一致，状态差异全靠颜色表达。
 *
 * 四个字形都是 1 列宽（非 emoji），所以 DOT_CELL_WIDTH = 1，不需要补空格。
 */
const DOT_FILLED = "●";
const DOT_HOLLOW = "○";
/** 每个进度点占的列数（取最宽字形的宽度；当前两种字形都是 1 列）。 */
const DOT_CELL_WIDTH = 1;
/** 未开始点的颜色（暗灰，别和绿/黄抢视线）。 */
const DOT_PENDING_RGB: Rgb = PALETTE_MUTED;

/**
 * 固定窗口：一次最多显示几个子代理块，其余折叠成「还有 N 个」。
 *
 * **不轮播**：早期做过"每 2.5s 往后挪一格"，但每换一屏窗口内容整体变一次、屏幕
 * 跟着重排（等高补齐也挡不住），读起来很吵。现在固定显示**前 N 个**，其余按
 * 按用户配置的展开键展开。
 */
const CHILD_WINDOW = 3;
/** 并行块里"执行内容"窗口的行数（一屏要放 3 块，所以比单个/链式矮）。 */
const PARALLEL_TAIL_LINES = 3;

/**
 * 选出当前要显示的块（纯函数，便于单测）。
 *
 * - 展开态 / 总数 ≤ 窗口：全部显示
 * - 否则：**前 N 个**（不再随时间轮播）
 */
export function windowedChildren<T>(
	children: readonly T[],
	expanded: boolean,
): { visible: T[]; hidden: number; indices: number[] } {
	if (expanded || children.length <= CHILD_WINDOW) {
		return {
			visible: [...children],
			hidden: 0,
			indices: children.map((_item, index) => index),
		};
	}
	const visible = children.slice(0, CHILD_WINDOW);
	return {
		visible,
		hidden: children.length - CHILD_WINDOW,
		indices: visible.map((_item, index) => index),
	};
}

/**
 * 链式只看"当前这一步"：正在跑的那步优先，否则第一个待处理，都结束了显示最后一步。
 *
 * 链式是严格串行的，同时只有一步在动；把 3 步全铺出来只是重复历史（而且每步任务里
 * 还塞着上一步的完整输出）。只显示当前步 → 高度恒定、注意力集中在正在发生的事上。
 */
export function chainWindowChildren<T extends { status: string }>(
	children: readonly T[],
	expanded: boolean,
): { indices: number[]; hidden: number } {
	if (expanded || children.length <= 1) {
		return { indices: children.map((_item, index) => index), hidden: 0 };
	}
	const running = children.findIndex((child) => child.status === "running");
	if (running >= 0) return { indices: [running], hidden: children.length - 1 };
	const pending = children.findIndex((child) => child.status === "pending");
	if (pending >= 0) return { indices: [pending], hidden: children.length - 1 };
	// 全部结束：显示最后一步（它的结论就是返回给主 agent 的最终结果）
	return { indices: [children.length - 1], hidden: children.length - 1 };
}

/**
 * 渲染窗口内的块（带内容签名缓存）。
 *
 * 缓存只为"别每帧重渲全部块"：8 个任务时旧实现要把 8 块都渲染一遍（只为显示 3 个），
 * 现在签名命中直接复用上次的行。签名覆盖宽度、展开态、状态、用量、消息条数与 model，
 * 流式中只有正在跑的那个块会失效。
 *
 * **不再做等高补齐**：窗口固定（前 3 个）、每块高度在流式中基本恒定，补齐只剩副作用
 * （把"最高的那一块"的高度套到别的块上，补出大片空白）。
 */
function renderCachedBlocks(options: {
	state: SubagentPanelState;
	children: readonly SubagentChildLike[];
	indices: readonly number[];
	/**
	 * 某块"是否在动"的唯一来源：签名与 build 都用它。
	 * 之前签名用 `child.status === "running"`、build 用 `this.running && isChildActive(child)`，
	 * 两者对 `pending` 的判断不一致 → pending 块签名不变、缓存永久命中、扫光/耗时冻住。
	 */
	runningOf: (child: SubagentChildLike) => boolean;
	build: (child: SubagentChildLike, index: number, running: boolean) => string[];
	/** 缓存签名里要带上的额外状态（展开态等）。 */
	extra: string;
	width: number;
	/** 本次 render 的时间戳（与 CachedView 同源，一帧只取一次钟）。 */
	now: number;
}): string[] {
	const { state, children, indices, build, extra, width, runningOf, now } = options;
	state.blockCache ??= new Map<string, { signature: string; lines: string[] }>();

	const renderOne = (index: number): string[] => {
		const child = children[index]!;
		// running 只在这里算一次，签名与 build 共用，杜绝"签名说没动、渲染却在动"的冻屏。
		const running = runningOf(child);
		// 与 AgentBlockView.cacheKey() 共用同一个签名函数，别再各拼一份。
		const signature = childCacheSignature(child, {
			width,
			extra,
			running,
			now,
		});
		const cached = state.blockCache!.get(childKey(index));
		if (cached !== undefined && cached.signature === signature) return cached.lines;
		const lines = build(child, index, running);
		state.blockCache!.set(childKey(index), { signature, lines });
		return lines;
	};

	const lines: string[] = [];
	for (const index of indices) lines.push(...renderOne(index));
	return lines;
}

/**
 * 块顶部那一行「进度 + 汇总」。
 *
 * 运行中：`●●○ 1 运行中, 1 待处理`（token 还在涨，写进来会一直跳，所以不写）
 * 完成态：`●●● 3/3 完成 · in 55k · out 3.9k · cache 62.1%`
 *         —— 汇总并进这一行，所以**不需要单独的 Total 行了**。
 */
function statusLine(
	results: readonly SubagentChildLike[],
	mode: SubagentDetailsLike["mode"],
	running: boolean,
	/**
	 * 计划里的总数量（链式用 `args.chain.length`）。
	 *
	 * 链式的 details.results 是**执行一步长一个**的，如果只看 results，进度点就会
	 * 一个一个冒出来；这里按计划总数画满，未开始的补成 `○`，一眼就能看到"一共几步"。
	 */
	expectedTotal?: number,
): string {
	const chain = mode === "chain";
	const active = results.some(isChildActive);
	const total = Math.max(results.length, expectedTotal ?? 0);
	const notStarted = Math.max(0, total - results.length);
	const done = results.filter((child) => child.status === "completed").length;
	const failed = results.filter(
		(child) => child.status === "failed" || child.status === "aborted",
	).length;

	// 进度点：实心 ● = 已结束（绿=成功 / 红=失败），空心 ○ = 未结束（黄=执行中 / 灰=未开始）。
	// 每个点补齐到 DOT_CELL_WIDTH 列 + 点间一个空格：四个字形都是 1 列，补齐是
	// 空操作，但保留这层，将来换字形（比如又引入 2 列宽的符号）时点位仍然不抖。
	const dots = [...results, ...Array.from({ length: notStarted }, () => undefined)]
		.map((child) => {
			const done = child?.status === "completed";
			const bad = child?.status === "failed" || child?.status === "aborted";
			const runningNow = child?.status === "running";
			// 空心 = 未完成，实心 = 已完成；颜色再区分"进行中 / 成功 / 失败"。
			const glyph = done || bad ? DOT_FILLED : DOT_HOLLOW;
			const rgb = done ? PALETTE_OK : bad ? PALETTE_BAD : runningNow ? PALETTE_WARN : DOT_PENDING_RGB;
			const pad = Math.max(0, DOT_CELL_WIDTH - visibleWidth(glyph));
			return `${sgr(rgb)}${glyph}${" ".repeat(pad)}${RESET_FG}`;
		})
		.join(" ");

	let text: string;
	if (running || active) {
		const runningCount = results.filter((child) => child.status === "running").length;
		const pendingCount =
			results.filter((child) => child.status === "pending").length + notStarted;
		const parts: string[] = [];
		if (runningCount > 0) parts.push(`${runningCount} 运行中`);
		if (pendingCount > 0) parts.push(`${pendingCount} 待处理`);
		if (failed > 0) parts.push(`${failed} 失败`);
		text = `${dots}${parts.length > 0 ? ` ${parts.join(", ")}` : ""}`;
	} else {
		const head = chain ? `${done}/${total} 步完成` : `${done}/${total} 完成`;
		const usage = totalUsage(results);
		// 命中率文案与各块底行共用 hitRateText（避免同一屏出现两种"绿"）。
		const rateText = hitRateText(cacheHitRate(usage));
		text =
			`${dots} ${head}` +
			(failed > 0 ? ` · ${failed} 失败` : "") +
			` · in ${formatTokens(usage.input)} · out ${formatTokens(usage.output)}` +
			` · cache ${rateText}`;
	}
	return `${UI_INDENT}${BLANK_CONNECTOR}${BOLD_ON}${text}${BOLD_OFF}${RESET_FG}`;
}

// ---- 基础视图 ---------------------------------------------------------------

/** 单行视图：按宽度**截断**（不是换行），用于退化路径。 */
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

/** 标题视图；完成态可保留调用区任务，运行态由统一窗口负责任务 + 活动输出。 */
class HeaderView extends CachedView {
	private readonly title: () => string;
	private readonly task?: () => string | undefined;

	constructor(title: () => string, task?: () => string | undefined) {
		super();
		this.title = title;
		this.task = task;
	}

	protected override cacheKey(): string {
		return `${this.title()}\u0000${this.task?.() ?? ""}`;
	}

	protected renderLines(width: number): string[] {
		const lines = [truncateToWidth(this.title(), Math.max(1, width), "…")];
		const task = this.task?.();
		return task === undefined ? lines : [...lines, ...taskLines(task, width)];
	}
}

// ---- 运行中：整块（并行 / 链式） --------------------------------------------

/** 单个模式调用区的统一正文窗口；结果区只更新共享 source，避免双画。 */
class SingleCallWindow extends CachedView {
	private readonly task: string;
	private readonly state: SubagentPanelState;
	private readonly theme: ThemeLike;
	private readonly expanded: boolean;

	constructor(task: string, state: SubagentPanelState, theme: ThemeLike, expanded: boolean) {
		super();
		this.task = task;
		this.state = state;
		this.theme = theme;
		this.expanded = expanded;
	}

	protected override cacheKey(): string {
		return `${this.task}\u0000${this.state.liveVersion ?? 0}\u0000${this.expanded ? 1 : 0}`;
	}

	protected renderLines(width: number): string[] {
		return subagentWindowLines({
			task: this.task,
			body: this.state.liveText,
			fallback: "(执行中…)",
			width,
			theme: this.theme,
			running: true,
			expanded: this.expanded,
		});
	}
}

/** 单个模式结果区的底行；正文已经由调用区的共享窗口负责。 */
class SingleFooterView extends CachedView {
	private readonly state: SubagentPanelState;

	constructor(state: SubagentPanelState) {
		super();
		this.state = state;
	}

	protected override cacheKey(): string {
		const child = this.state.singleChild;
		return child === undefined ? "" : childFooterText(child);
	}

	protected renderLines(_width: number): string[] {
		const child = this.state.singleChild;
		return child === undefined ? [] : [footerLine(child)];
	}
}

class MultiAgentView extends CachedView {
	private readonly details: SubagentDetailsLike;
	private readonly state: SubagentPanelState;
	private readonly theme: ThemeLike;
	private readonly running: boolean;
	/** 计划里的总数量（链式从 args.chain.length 来）。 */
	private readonly expectedTotal: number | undefined;
	/**
	 * 展开态（用户配置的展开键**或鼠标点击**都会让 pi 调 setExpanded → 这里拿到 true）。
	 *
	 * 运行中也要响应：以前这里写死 false，所以点击/快捷键都没反应，只有结束后展开
	 * 才看得出来。展开后显示全部子代理（不再折叠成「还有 N 个」），执行窗口也放宽。
	 */
	private readonly expanded: boolean;

	constructor(
		details: SubagentDetailsLike,
		state: SubagentPanelState,
		theme: ThemeLike,
		running: boolean,
		expectedTotal?: number,
		expanded = false,
	) {
		super();
		this.details = details;
		this.state = state;
		this.theme = theme;
		this.running = running;
		this.expectedTotal = expectedTotal;
		this.expanded = expanded;
	}

	protected override cacheKey(now: number): string {
		// 状态行与每个块都从 results 里取数：用与块缓存同一个「状态签名」，
		// 别在这里再手拼 status/in/out（以前漏了 cacheRead/cacheWrite，
		// 命中率变了外层缓存不失效，块内签名根本没机会跑）。
		const sig = this.details.results.map((child) => childStateSignature(child)).join("\u0000");
		// 运行中带 50ms 帧号（扫光/耗时需要重画）；窗口已固定，不需要相位。
		return [
			this.details.mode,
			String(this.expectedTotal ?? ""),
			this.expanded ? 1 : 0,
			sig,
			this.running ? this.tick(now, SIGNATURE_TICK_FAST_MS) : 0,
		].join("\u0000");
	}

	protected renderLines(width: number): string[] {
		// 外层标题由 renderCall 负责（模式/任务数）；这里先给一行进度，再铺窗口内的块。
		const lines: string[] = [
			statusLine(this.details.results, this.details.mode, this.running, this.expectedTotal),
		];
		const selection =
			this.details.mode === "chain"
				? chainWindowChildren(this.details.results, this.expanded)
				: windowedChildren(this.details.results, this.expanded);
		const { hidden, indices } = selection;
		lines.push(
			...renderCachedBlocks({
				now: this.renderNow,
				state: this.state,
				children: this.details.results,
				indices,
				runningOf: (child) => this.running && isChildActive(child),
				extra: `run:${this.running ? 1 : 0}:exp:${this.expanded ? 1 : 0}`,
				width,
				build: (child, index, running) =>
					new AgentBlockView({
						child,
						state: this.state,
						theme: this.theme,
						running,
						expanded: this.expanded,
						showTitle: true,
						nest: CHILD_NEST,
						index,
						// 并行块一屏要放 3 个，执行内容只留 3 行（展开态放宽到 4 行）；
						// 单个/链式保持 3 行。
						tailLines:
							this.details.mode === "parallel" && !this.expanded
								? PARALLEL_TAIL_LINES
								: undefined,
					}).render(width),
			}),
		);
		if (hidden > 0) {
			lines.push(
				`${UI_INDENT}${CHILD_NEST}${PREVIEW_CONNECTOR_REST}${this.theme.fg(
					"muted",
					this.details.mode === "chain"
						? `… 还有 ${hidden} 步（${expandKey()} 展开全部）`
						: `… 还有 ${hidden} 个子代理（${expandKey()} 展开全部）`,
				)}`,
			);
		}
		return lines;
	}
}

class SubagentResultView extends CachedView {
	private readonly details: SubagentDetailsLike;
	private readonly theme: ThemeLike;
	private readonly expanded: boolean;
	private readonly state: SubagentPanelState;
	/** 返回给主 agent 的结论（`result.content`，单个模式的权威来源）。 */
	private readonly resultText: string;
	/** 内容版本号：构造时算一次（P1：避免每帧 cacheKey 里对全文做 O(n) 哈希）。 */
	private readonly resultVersion: number;
	private readonly expectedTotal: number | undefined;
	/**
	 * 上一次 render 时每个子代理块占的行区间（相对本组件的 y）。
	 *
	 * 用来把点击坐标映射到"点了哪个子代理"，然后弹只读结果窗。
	 * render 每帧都会重算，所以 handleMouse 用到的永远是"屏幕上那一份"布局。
	 */
	private blockRanges: Array<{ index: number; start: number; end: number }> = [];

	constructor(
		details: SubagentDetailsLike,
		theme: ThemeLike,
		expanded: boolean,
		state: SubagentPanelState,
		resultText: string,
		expectedTotal?: number,
	) {
		super();
		this.details = details;
		this.theme = theme;
		this.expanded = expanded;
		this.state = state;
		this.resultText = resultText;
		this.resultVersion = textVersion(resultText);
		this.expectedTotal = expectedTotal;
	}

	protected override cacheKey(): string {
		return [
			this.details.mode,
			this.expanded ? 1 : 0,
			String(this.expectedTotal ?? ""),
			// 每个子代理用同一个状态签名（cacheRead/cacheWrite/stopReason/错误信息都在内）。
			// 以前只拼 status:in:out，缓存命中后内层 childCacheSignature 再全也跑不到。
			this.details.results.map((child) => childStateSignature(child)).join("\u0000"),
			// 等长改写也要失效：只比长度会让结果视图停在旧结论上。
			// 版本号构造时算一次（this.resultVersion），每帧不再 O(n) 哈希。
			this.resultVersion,
		].join("\u0000");
	}

	protected renderLines(width: number): string[] {
		if (this.details.mode === "single") {
			const lines = this.singleLines(width);
			// 单个模式没有状态行，整块就是唯一可点目标。**必须记录行区间**：
			// handleMouse 只查 blockRanges，不写的话点单个子代理永远不弹窗
			// （以前只有多块分支写，单个模式静默地退化成 pi 的展开/收起）。
			this.blockRanges = [{ index: 0, start: 0, end: lines.length }];
			return lines;
		}
		return this.multiLines(width);
	}

	/**
	 * 单个：任务 + 结论 + 过程摘要 + 底行（调用区完成后只保留标题）。
	 *
	 * 和并行/链式里的每一块是**同一个渲染器**（AgentBlockView），只是这里
	 * showTitle=false、结论来自 result.content。
	 */
	private singleLines(width: number): string[] {
		return new AgentBlockView({
			child: this.details.results[0]!,
			state: this.state,
			theme: this.theme,
			running: false,
			expanded: this.expanded,
			showTitle: false,
			showTask: false,
			resultText: this.resultText,
			index: 0,
		}).render(width);
	}

	/**
	 * 点击某个子代理块 → 弹只读结果窗（只显示它返回给主 agent 的结论）。
	 *
	 * pi 的 `MouseRegion.handleMouse` 会先把事件转发给子组件，所以这里能抢在
	 * pi 的"点击展开/收起"之前拿到点击；返回 `{ handled: true }` 就不再冒泡。
	 * 滚轮不拦（`return undefined`），让 pi 正常滚动 transcript。
	 */
	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.type === "wheel") return undefined;
		// **只处理 press**：一次物理点击 pi 会先发 press、再发 click（release 时合成），
		// 两种都处理就会连开两个弹窗 —— 于是要按两次 Esc 才能关完。
		if (event.type !== "press") return undefined;
		if (event.button !== "left") return undefined;
		const hit = this.blockRanges.find(
			(range) => event.y >= range.start && event.y < range.end,
		);
		if (hit === undefined) return undefined;
		const child = this.details.results[hit.index];
		if (child === undefined) return undefined;
		void showChildResultOverlay(
			child,
			clockText(childClock(this.state, child, hit.index)),
		).catch(() => {
			// ui.custom 抛错时不要变成 unhandled rejection（会把 pi 进程带走）。
		});
		return { handled: true };
	}

	/**
	 * 并行 / 链式：状态行 + 每个子代理一块（与单个同款）+ Total。
	 *
	 * 每块自带标题（`\uF4BE 名称 · ⏱ 耗时 · ✓`），所以不再需要 `───` 分隔线
	 * ——那套是 pi 默认渲染的视觉，和这里的 Nerd Font 块不搭。
	 */
	private multiLines(width: number): string[] {
		const theme = this.theme;
		const results = this.details.results;

		// 进度 + 用量合并成一行（替代以前的独立 Total 行）
		const lines = [statusLine(results, this.details.mode, false, this.expectedTotal)];

		// 窗口化（固定前 3 个 / 展开全部）。
		const selection =
			this.details.mode === "chain"
				? chainWindowChildren(results, this.expanded)
				: windowedChildren(results, this.expanded);
		const { hidden, indices } = selection;
		// 先逐块渲染并记录行区间（供 handleMouse 判断"点了哪个子代理"）。
		this.blockRanges = [];
		let cursor = lines.length;
		for (const index of indices) {
			const blockLines = renderCachedBlocks({
				now: this.renderNow,
				state: this.state,
				children: results,
				indices: [index],
				runningOf: () => false,
				extra: `done:${this.expanded ? 1 : 0}`,
				width,
				build: (child, childIndex) =>
					new AgentBlockView({
						child,
						state: this.state,
						theme,
						running: false,
						expanded: this.expanded,
						showTitle: true,
						nest: CHILD_NEST,
						index: childIndex,
					}).render(width),
			});
			lines.push(...blockLines);
			this.blockRanges.push({ index, start: cursor, end: cursor + blockLines.length });
			cursor += blockLines.length;
		}
		if (hidden > 0) {
			lines.push(
				`${UI_INDENT}${CHILD_NEST}${PREVIEW_CONNECTOR_REST}${theme.fg(
					"muted",
					this.details.mode === "chain"
						? `… 还有 ${hidden} 步（${expandKey()} 展开全部）`
						: `… 还有 ${hidden} 个子代理（${expandKey()} 展开全部）`,
				)}`,
			);
		}

		if (!this.expanded) {
			lines.push(
				`${UI_INDENT}${PREVIEW_CONNECTOR_REST}${theme.fg("muted", `（${expandKey()} 展开）`)}`,
			);
		}
		return lines;
	}
}

// ---- 渲染器入口 -------------------------------------------------------------

/** 链式计划里的总步数（`args.chain.length`）；其它模式返回 undefined。 */
function chainTotalFromArgs(args: unknown): number | undefined {
	const chain = (args as { chain?: unknown } | undefined)?.chain;
	return Array.isArray(chain) && chain.length > 0 ? chain.length : undefined;
}

function detailsOf(result: ToolResultLike): SubagentDetailsLike | undefined {
	const details = (result as { details?: unknown }).details;
	if (!details || typeof details !== "object") return undefined;
	const candidate = details as SubagentDetailsLike;
	if (!Array.isArray(candidate.results) || candidate.results.length === 0) return undefined;
	return candidate;
}

/** subagent 面板（single / parallel / chain 统一入口）。 */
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
			// 用 context.isPartial 而不是写死 true：结束后 renderCall 仍会重渲染，
			// 写死 true 会让标题永远扫光、耗时一直往上涨。
			touchClock(state, context.isPartial);
			// 参数流式期间，单个模式的任务与实时输出挂到同一个统一窗口；并行/链式
			// 仍由 result 区按子代理分别画自己的窗口。
			// 状态标记必须**惰性**读 state：pi 的 updateDisplay 先调 renderCall 再调
			// renderResult，后者才把这一帧的状态写进 state.mark。构造时就取会永远
			// 慢一帧（跑完还显示"执行中"）。
			const task = (args as { task?: unknown } | undefined)?.task;
			const taskText = typeof task === "string" && task.trim() ? task : undefined;
			const header = new HeaderView(
				() => {
					const mark = state.mark ?? { kind: context.isPartial ? "running" : "ok" };
					return `${UI_INDENT}${titleFromArgs(args, state, context.isPartial, mark)}`;
				},
				!context.isPartial && taskText !== undefined ? () => taskText : undefined,
			);
			state.callWindow = context.isPartial && taskText !== undefined;
			if (!context.isPartial || taskText === undefined) return header;
			return new HeaderBodyView(
				header,
				new SingleCallWindow(taskText, state, theme, context.expanded),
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
			const details = detailsOf(result);
			// 链式的 details.results 是逐步增长的；计划里的总步数只有 args 知道。
			const expectedTotal = chainTotalFromArgs(context.args);
			if (!details) {
				// 异常路径（没有 details）：退化成一行文本，不把块打没。
				return new LineView(
					() => `${UI_INDENT}${theme.fg("text", resultOutput(result) || "(无输出)")}`,
				);
			}
			// 把状态缓存下来：renderCall 拿不到 details，标题行尾的 ✓/✗/󰈑 靠它。
			state.mark = statusMark(details.results, options.isPartial);
			if (options.isPartial) {
				// 单个模式：调用区已经挂载任务 + 活动的统一窗口，结果区只更新 source
				// 并保留底行，避免同一份正文画两次。
				if (details.mode === "single" && details.results.length === 1) {
					const child = details.results[0]!;
					state.singleChild = child;
					const nextText = childActivityText(child.messages);
					if (state.liveText !== nextText) {
						state.liveText = nextText;
						state.liveVersion = (state.liveVersion ?? 0) + 1;
					}
					if (state.callWindow) return new SingleFooterView(state);
					return new AgentBlockView({
						child,
						state,
						theme,
						running: true,
						expanded: options.expanded,
						showTitle: false,
						showTask: false,
						index: 0,
					});
				}
				return new MultiAgentView(
					details,
					state,
					theme,
					true,
					expectedTotal,
					options.expanded,
				);
			}
			// 结束后：折叠摘要。
			return new SubagentResultView(
				details,
				theme,
				options.expanded,
				state,
				resultOutput(result),
				expectedTotal,
			);
		},
	};
}

/** 注册 subagent 面板渲染器（只有 subagent 命中，其余交还 pi）。 */
export function registerSubagentPanel(pi: ExtensionAPI): void {
	if (typeof pi.registerToolRenderer !== "function") return;
	// 结果弹窗要用 ctx.ui.custom，而渲染器里拿不到 ctx —— 在事件里存一份引用。
	captureOverlayUi(pi);
	// 只有 subagent 命中这个渲染器，其余工具交还 pi。
	pi.registerToolRenderer((toolName, next) => {
		if (toolName !== "subagent") return next();
		return subagentPanel();
	});
}
