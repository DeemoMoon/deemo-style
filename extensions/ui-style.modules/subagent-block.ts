/**
 * 子代理面板的**块视图层**：一个子代理块的完整渲染（任务 / 滚动输出 / 结论 / 底行）。
 *
 * 从 `subagent-panel.ts` 拆出来的原因：那里 5 个 class + 一堆行拼装助手混在一起，
 * 有效代码超过 700 行；而块渲染是其中最大、且**与面板外壳无关**的一块（单个模式、
 * 并行块、链式块都用它）。拆开后外壳只负责"摆几个块"（窗口选择 / 入口注册）。
 *
 * 依赖方向：`subagent-data.ts`（纯函数）→ 本文件（块渲染）→ `subagent-panel.ts`（外壳）。
 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
	PALETTE_MUTED,
	PREVIEW_CONNECTOR_FIRST,
	PREVIEW_CONNECTOR_REST,
	PREVIEW_CONNECTOR_WIDTH,
	RESET_FG,
	sgr,
	UI_INDENT,
	contentWidthOf,
} from "./theme.ts";
import type { ThemeLike } from "./theme.ts";
import {
	connectorLines,
} from "./connector-text.ts";
import { contentWindowRows } from "./content-window.ts";
import {
	touchClock,
} from "./block-clock.ts";
import { normalizeNewlines } from "./text-preview.ts";
import type {
	BlockClock,
} from "./block-clock.ts";
import { textVersion } from "./content-version.ts";
import { hiddenLinesHint } from "./pi-shapes.ts";
import {
	CachedView,
} from "./tail.ts";
import {
	childActivityText,
	childCacheSignature,
	childFirstTextOutput,
	childFooterText,
	childKey,
	childTitle,
	displayItems,
	failureText,
	isChildActive,
	processSummary,
	RESULT_SINGLE_ITEMS,
	SUBAGENT_TAIL_LINES,
	TASK_TEXT_RGB,
	TASK_WRAP_CLOSE,
	TASK_WRAP_OPEN,
} from "./subagent-data.ts";
import type {
	DisplayItem,
	SubagentChildLike,
	SubagentPanelState,
} from "./subagent-data.ts";

// ---- 渲染状态小助手 ---------------------------------------------------------

/**
 * 每个子代理的计时：运行中打点、结束就地定格（与工具面板同一套 BlockClock）。
 */
export function childClock(
	state: SubagentPanelState,
	child: SubagentChildLike,
	index: number,
): BlockClock {
	state.clocks ??= new Map();
	const key = childKey(index);
	let clock = state.clocks.get(key);
	if (!clock) {
		clock = {};
		state.clocks.set(key, clock);
	}
	touchClock(clock, isChildActive(child));
	return clock;
}

// ---- 共享块：任务行 / 结论行 / 过程摘要（单个与并行/链式共用同一套） --------

/**
 * 并行/链式里，每个子代理块相对外层再缩进一列数（嵌套一级）。
 *
 * 3 列 = 连接符 "⎿ "（字形 + 1 空格）的宽度：视觉上"这一块挂在上面那行下面"。
 * 单个模式不嵌套（nest = ""），因为它本身就是最外层。
 */
export const CHILD_NEST = "   ";

/**
 * 与 `PREVIEW_CONNECTOR_FIRST` **等宽但没有 ⎿** 的前缀（5 个空格）。
 *
 * 块顶部的状态行、子代理块的标题行用它：内容列与其它行严格对齐，但不再画连接符
 * ——这两行是"标题性质"的，挂个 ⎿ 反而像在连下一行。
 */
export const BLANK_CONNECTOR = " ".repeat(PREVIEW_CONNECTOR_WIDTH);

/**
 * 任务行：黄色、整段用「」包起来、续行对齐到「后面那个字。
 *
 * 宽度预算要把**三样**都扣掉：块缩进 + 连接符 + 引号（首行是「、续行是 hang）。
 * 漏掉 UI_INDENT_WIDTH 会让每行多算 1 列，靠 CachedView 的 truncateToWidth
 * 兜底切掉——那会吃掉最后一个字，首行/续行字数就对不上了。
 */
export function taskLines(task: string | undefined, width: number, nest = ""): string[] {
	if (!task || !task.trim()) return [];
	const openWidth = Math.max(1, visibleWidth(TASK_WRAP_OPEN));
	const contentWidth = Math.max(
		1,
		contentWidthOf(width, { nest, hang: openWidth }),
	);
	// 压掉空行：链式的任务里是上一步的完整输出，常带段落分隔（\n\n）。
	// 任务区是"这一步要做什么"的连续说明，中间夹空行只会把块撑高、读起来断断续续。
	const compact = normalizeNewlines(task).replace(/\n[ \t]*\n+/g, "\n");
	const wrapped = `${TASK_WRAP_OPEN}${compact}${TASK_WRAP_CLOSE}`;
	const hang = " ".repeat(openWidth);
	// 任务描述**完整显示**（不截断）：链式的任务里含 `{previous}` 被替换后的上一步
	// 输出，那是"这一步的输入"，截掉就看不到上下文了。只显示一个块时高度可控。
	return connectorLines(wrapped, {
		width,
		indent: UI_INDENT,
		nest,
		hang,
		contentWidth,
		styleSegment: (segment) => `${sgr(TASK_TEXT_RGB)}${segment}${RESET_FG}`,
	});
}

/**
 * 子代理正文的统一内容窗口。
 *
 * 任务是子代理自己的“目标”，作为完整的黄色固定前缀保留；运行输出 / 完成结论 /
 * 失败证据的正文窗口、折行、隐藏行数和展开提示全部交给 `contentWindowRows`。
 * 调用方不再维护独立的尾窗或结论折叠算法。
 */
export function subagentWindowLines(options: {
	task?: string;
	body?: string;
	width: number;
	theme: ThemeLike;
	running: boolean;
	expanded: boolean;
	maxRows?: number;
	/** 完成态正文预算；子代理保留原来的头 4 行预览口径。 */
	previewRows?: number;
	direction?: "tail" | "head";
	nest?: string;
	bodyStyle?: (line: string) => string;
	fallback?: string;
}): string[] {
	const nest = options.nest ?? "";
	const task = options.task?.trim() ?? "";
	const body = options.body?.trim() ?? "";
	const fallback = options.fallback ?? (options.running ? "(执行中…)" : "(无输出)");
	const bodyText = body || fallback;
	const contentWidth = Math.max(
		1,
		contentWidthOf(options.width, {
			nest,
			extra: options.running ? 1 : 0,
		}),
	);
	const window = contentWindowRows(bodyText, contentWidth, {
		running: options.running,
		expanded: options.expanded,
		maxRows: options.maxRows,
		previewRows: options.previewRows,
		direction: options.direction,
		hint: (hidden) => hiddenLinesHint(hidden),
		style: (line) => body === ""
			? options.theme.fg("muted", line)
			: (options.bodyStyle ?? ((text: string) => options.theme.fg("text", text)))(line),
	});

	// 任务是固定语义前缀：必须完整保留；活动/结论/错误证据才进入统一正文窗口。
	// 这样既复用 contentWindowRows 的折行、尾窗和展开生命周期，又不让长任务在
	// 运行尾窗里消失，保留子代理面板原有的可读性。
	const taskRows = task ? taskLines(task, options.width, nest) : [];
	const bodyRows = window.hint === undefined
		? window.rows
		: [options.theme.fg("muted", window.hint), ...window.rows];
	const out = [...taskRows, ...bodyRows.map((line, index) => {
		const prefix = index === 0 && taskRows.length === 0
			? PREVIEW_CONNECTOR_FIRST
			: PREVIEW_CONNECTOR_REST;
		return `${UI_INDENT}${nest}${prefix}${line}`;
	})];
	if (options.running && out.length > 0) {
		const last = out.length - 1;
		out[last] = `${truncateToWidth(out[last] ?? "", Math.max(0, options.width - 1), "")}${options.theme.fg("dim", "▍")}`;
	}
	return out;
}

/** 底行：输入/输出 token · 模型 · 思考强度 · 命中率（一块的最后一行）。 */
export function footerLine(child: SubagentChildLike, nest = ""): string {
	return `${UI_INDENT}${nest}${PREVIEW_CONNECTOR_REST}${sgr(PALETTE_MUTED)}${childFooterText(child)}${RESET_FG}`;
}

/** 过程摘要一行（`N 次工具调用`），没有调用时不产生行。 */
export function processSummaryLine(child: SubagentChildLike, theme: ThemeLike, nest = ""): string[] {
	const summary = processSummary(child.messages);
	return summary === undefined
		? []
		: [`${UI_INDENT}${nest}${PREVIEW_CONNECTOR_REST}${theme.fg("muted", summary)}`];
}

/**
 * 一个子代理块的完整渲染（运行中 / 完成态共用）。
 *
 * 「和单个 agent 一样的样式」就靠这里统一：
 *   [标题（可选）] → 任务行（黄） → 滚动输出 或 结论 → [过程摘要] → 底行
 *
 * - 单个模式：标题由 renderCall 画，这里 showTitle=false（否则重复两行）
 * - 并行/链式：每块自己带标题（showTitle=true），所以每块看起来就是一个
 *   缩小版的单个 agent
 */
export class AgentBlockView extends CachedView {
	private readonly child: SubagentChildLike;
	private readonly state: SubagentPanelState;
	private readonly theme: ThemeLike;
	private readonly running: boolean;
	private readonly expanded: boolean;
	private readonly showTitle: boolean;
	/** 单个模式任务由调用区显示；并行/链式每个块自己显示任务。 */
	private readonly showTask: boolean;
	/** 正文（任务/结论/过程/底行）的额外缩进。 */
	private readonly nest: string;
	private readonly index: number;

	/** 完成态的结论文本（单个模式来自 result.content，多块模式来自各自 messages）。 */
	private readonly resultText: string | undefined;
	/** resultText 的版本号：构造时算一次（P1）。 */
	private readonly resultVersion: number;
	/** 统一内容窗口的正文预算；并行/链式折叠态通过调用方压到 3 行。 */
	private readonly tailLines: number | undefined;

	constructor(options: {
		child: SubagentChildLike;
		state: SubagentPanelState;
		theme: ThemeLike;
		running: boolean;
		expanded: boolean;
		showTitle: boolean;
		/** 单个模式任务由调用区显示时传 false；并行/链式每块自己显示任务。 */
		showTask?: boolean;
		/** 整块再缩进的前缀（并行/链式的块嵌在外层标题下面）。 */
		nest?: string;
		/** 该子代理在 `details.results` 里的下标（计时/尾窗的稳定键）。 */
		index: number;
		/** 只有单个模式需要外部结论（多块各自从 messages 取），不传就不显示结论。 */
		resultText?: string;
		/** 尾窗行数（并行块压到 3 行）；进缓存 key，变了要失效。 */
		tailLines?: number;
	}) {
		super();
		this.child = options.child;
		this.state = options.state;
		this.theme = options.theme;
		this.running = options.running;
		this.expanded = options.expanded;
		this.showTitle = options.showTitle;
		this.showTask = options.showTask !== false;
		this.nest = options.nest ?? "";
		this.index = options.index;

		this.resultText = options.resultText;
		this.resultVersion = options.resultText === undefined ? 0 : textVersion(options.resultText);
		this.tailLines = options.tailLines ?? SUBAGENT_TAIL_LINES;
	}

	protected override cacheKey(now: number): string {
		// 与 renderCachedBlocks 共用同一份签名，避免两处口径分叉造成缓存冻屏。
		return childCacheSignature(this.child, {
			now,
			running: this.running,
			expanded: this.expanded,
			showTitle: this.showTitle,
			showTask: this.showTask,
			nest: this.nest,
			tailLines: this.tailLines,
			resultVersion: this.resultVersion,
		});
	}

	invalidate(): void {
		super.invalidate();
	}

	protected renderLines(width: number): string[] {
		const theme = this.theme;
		const lines: string[] = [];

		// 1) 标题（多块模式才有；单个模式的标题在 renderCall 里）
		if (this.showTitle) {
			const clock = childClock(this.state, this.child, this.index);
			lines.push(
				`${UI_INDENT}${BLANK_CONNECTOR}${childTitle(this.child, clock, this.running)}`,
			);
		}

		// 2) 任务作为固定语义前缀交给统一适配器；活动输出、结论/错误证据
		// 进入 contentWindowRows，避免调用区与结果区各自维护窗口算法。
		// 3) 失败：错误证据进入统一内容窗口，不再另起一套折行规则。
		const failure = failureText(this.child);
		if (failure) {
			lines.push(
				...subagentWindowLines({
					task: this.showTask ? this.child.task : undefined,
					body: failure,
					width,
					theme,
					running: false,
					expanded: this.expanded,
					maxRows: this.tailLines,
					bodyStyle: (line) => theme.fg("error", line),
				}),
			);
			lines.push(footerLine(this.child, this.nest));
			return lines;
		}

		if (this.running) {
			// 4a) 运行中：最新活动进入统一尾窗（末行 ▍）。
			const label = this.child.status === "pending" ? "(等待中…)" : "(执行中…)";
			lines.push(
				...subagentWindowLines({
					task: this.showTask ? this.child.task : undefined,
					body: childActivityText(this.child.messages),
					fallback: label,
					width,
					theme,
					running: true,
					expanded: this.expanded,
					maxRows: this.tailLines,
				}),
			);
		} else {
			// 4b) 完成：结论进入统一窗口（默认仍取该子代理自己的最后一条 assistant 文本）。
			const conclusion = (this.resultText ?? childFirstTextOutput(this.child.messages)).trim();
			lines.push(
				...subagentWindowLines({
					task: this.showTask ? this.child.task : undefined,
					body: conclusion,
					width,
					theme,
					running: false,
					expanded: this.expanded,
					maxRows: this.tailLines,
					previewRows: 4,
					direction: "head",
				}),
			);
			// 5) 过程：折叠态只留一行摘要；展开态铺完整工具调用列表
			//    （text 片段已经作结论显示过，这里只取 toolCall，避免同一段文字出现两遍）。
			if (this.expanded) {
				const process = processItems(displayItems(this.child.messages));
				for (const line of collapsedItemLines(process, RESULT_SINGLE_ITEMS, theme)) {
					lines.push(`${UI_INDENT}${this.nest}${PREVIEW_CONNECTOR_REST}${line}`);
				}
			} else {
				lines.push(...processSummaryLine(this.child, theme, this.nest));
			}
		}

		// 6) 底行
		lines.push(footerLine(this.child, this.nest));
		return lines;
	}
}

// ---- 结束态：折叠摘要 -------------------------------------------------------

/** 折叠态的 display item 行（调用方已经用 processItems 过滤成纯工具调用）。 */
export function collapsedItemLines(
	items: readonly DisplayItem[],
	limit: number,
	theme: ThemeLike,
): string[] {
	const shown = items.slice(-limit);
	const lines: string[] = [];
	const skipped = items.length - shown.length;
	if (skipped > 0) lines.push(theme.fg("muted", `... 前面还有 ${skipped} 项`));
	for (const item of shown) {
		if (item.type !== "toolCall") continue;
		lines.push(`${theme.fg("muted", "→ ")}${theme.fg("text", item.name)}`);
	}
	return lines;
}

/**
 * 过程项 = 只取工具调用。
 *
 * messages 里的 text 片段已经作为「结论」显示过了，展开时再铺一遍就会在同一个块里
 * 出现两遍同样的文字。
 */
export function processItems(items: readonly DisplayItem[]): DisplayItem[] {
	return items.filter((item) => item.type === "toolCall");
}
