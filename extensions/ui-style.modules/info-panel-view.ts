/**
 * 会话信息面板 —— 数据与纯渲染层（从 info-panel.ts 拆出，D4）
 *
 * 只放：数据采集（collectSessionInfoView / collectContextBreakdown）、纯渲染函数
 * （buildSessionInfoRows / framePanel / cellsLine / fieldRow …）、相关类型与常量、
 * 模块级增量统计器。组件本身（SessionInfoPanel、交互、注册入口）仍在 info-panel.ts。
 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
	BOLD_OFF,
	BOLD_ON,
	fg24,
	RESET_FG,
	sgr,
} from "./theme.ts";
import {
	fitToWidth,
	contextUsageCached,
	formatDateOnly,
	formatDuration,
	formatTimeOnly,
	formatTokens,
} from "./text.ts";
import {
	stripAnsi,
} from "./ansi.ts";
import {
	formatCwd,
	shortenPathLine,
} from "./path-text.ts";
import { supportedThinkingLevels } from "./levels.ts";
import { createSessionStatsComputer, createUsageByKindComputer, sessionCreatedAt, type SessionStats, type StatEntryLike, type UsageKindStat } from "./session-stats.ts";
import { type SessionResources } from "./resource-cache.ts";
import { contextPercentRgb } from "./context-bar.ts";
import { CONTEXT_PART_COLORS, contextBreakdown, type ContextBreakdown, type ContextMessageLike } from "./context-breakdown.ts";


// 信息面板的增量统计器（B3/D5）：分支 append-only，复用同一实例，避免每次
// 刷新（r / 切模型 / 改名）都对全分支重扫一遍 computeSessionStats +
// collectUsageByKind。与状态栏同一套增量口径（createSessionStatsComputer）。
const sessionStatsComputer = createSessionStatsComputer();
const usageByKindComputer = createUsageByKindComputer();

/** 弹窗宽度策略：内容宽度 = 最长一行，夹在 [MIN_INNER, max] 之间。 */
export const MIN_INNER = 54; // 至少放得下底部提示（见 HINT_IDLE）
export const MAX_INNER = 74;
/** 边框 + 左右各一列内边距。 */
export const FRAME_EXTRA = 4;
/** 终端太窄时留出的余量（避免贴边）。 */
const TERMINAL_MARGIN = 4;

/** 标签列宽：两个全角字（4 列）+ 2 列间隔。 */
const LABEL_WIDTH = 6;
/** 同一行多格之间的间隔。 */
const CELL_GAP = 3;
/** 下拉列表最多同时显示多少项（超过就滚动）。 */
export const DROPDOWN_MAX_VISIBLE = 8;
/** 下拉框内部左右各留一列。 */
export const DROPDOWN_PAD = 2;

/**
 * pi 的 usage.cost 单位是美元；显示 ￥ 前按此近似汇率换算。
 * 固定值，会随真实汇率漂移，不用于对账（费用/Total 从状态栏移过来后就放这里）。
 */
const USD_TO_CNY = 7.2;

/** 外部用量 kind 的短标签（标签列只放得下两个全角字，与其它行对齐）。 */
const USAGE_KIND_LABELS: Record<string, string> = {
	subagent: "代理",
	cache_warm: "预热",
};
/** 模型/思考行右侧的点击箭头。 */
export const ARROW_LEFT = "\u2039";
const ARROW_RIGHT = "\u203A";
export const ARROW_ZONE = `${ARROW_LEFT} ${ARROW_RIGHT}`;
/** 下拉列表布局：模型 id 列窄一点，把宽度让给 provider/窗口说明。 */
export const DROPDOWN_LAYOUT = { minPrimaryColumnWidth: 22, maxPrimaryColumnWidth: 24 };
/** 双击改名后的反显（SGR 7 / 27）。 */
const SELECT_ALL_ON = "\x1b[7m";
const SELECT_ALL_OFF = "\x1b[27m";

/** 可编辑的三项（Tab / ↑↓ 切换焦点）。 */
export type EditableField = "name" | "model" | "thinking";

export const FIELDS: EditableField[] = ["name", "model", "thinking"];

const FOCUS_MARK = "\u25B8";
/** 内容行统一左缩进一列（与焦点标记 ▸ 同宽，焦点切换时文字不跳）。 */
const IND = " ";
/** framePanel 的正文行前缀 “│ ” 占 2 列；鼠标坐标是整行坐标，要补上它。 */
export const ROW_PREFIX_WIDTH = 2;

// ---- 纯函数（可单测） ------------------------------------------------------

/** 弹窗里用到的模型最小形状（避免依赖 pi-ai 的 Model 类型）。 */
export interface ModelLike {
	id: string;
	provider: string;
	contextWindow?: number;
	reasoning?: boolean;
	thinkingLevelMap?: Record<string, unknown> | null;
}

/** 模型的稳定标识（provider/id），用于比较"是不是同一个模型"。 */
export function modelKey(model: ModelLike | undefined): string {
	return model ? `${model.provider}/${model.id}` : "";
}

/** 模型显示名：`id (provider)`，过宽时由调用方截断。 */
export function modelLabel(model: ModelLike | undefined): string {
	if (!model) return "no-model";
	return `${model.id} (${model.provider})`;
}

/** 点击列 → 光标下标（宽字符按 visibleWidth 累加）。 */
export function cursorAtColumn(chars: string[], column: number): number {
	if (column <= 0) return 0;
	let width = 0;
	for (let i = 0; i < chars.length; i++) {
		const charWidth = visibleWidth(chars[i]!);
		if (width + charWidth / 2 >= column) return i;
		width += charWidth;
	}
	return chars.length;
}

/** 一行里的值可以带 ANSI。 */
export interface Cell {
	label: string;
	value: string;
}

/** 内容行：文本 + 该行对应的可编辑字段（有则说明是可改的行）。 */
export interface ContentRow {
	text: string;
	field?: EditableField;
	/** 该行自然宽度（箭头行只算到箭头为止，不能用来量整行）。 */
	minWidth?: number;
	/** `‹ ›` 箭头在该行里的起始列（0 基，未着色文本计算，供鼠标命中用）。 */
	arrowsCol?: number;
	/** 值在该行里的起始列（改名时把点击位置换算成光标位置）。 */
	valueCol?: number;
	/** 这一行属于内联下拉（用于算下拉区间 / 鼠标转发）。 */
	dropdown?: boolean;
}

/** 打开面板时从 ctx 抓的一份快照。 */
export interface SessionInfoView {
	model: ModelLike | undefined;
	thought: string;
	sessionName: string;
	cwd: string;
	/** 会话存档文件（jsonl）绝对路径；新会话首次写入前可能为空。 */
	sessionFile?: string;
	/** 会话目录（未写入文件时的回退显示）。 */
	sessionDir?: string;
	stats: SessionStats;
	entryCount: number;
	/** 当前会话已加载的技能 / 扩展 / MCP（resource-scan.ts 的扫描口径）。 */
	resources: SessionResources;
	/** 可切换的模型列表（scoped 优先）。 */
	models: ModelLike[];
	/** 模型下标（编辑用；当前模型不在列表里时为 -1）。 */
	modelIndex: number;
	/** 外部用量按 kind 的拆分（子代理 / cache_warm…）；无则省略。 */
	usageByKind?: UsageKindStat[];
	/** 上下文构成（拿不到投影时省略，整段不渲染；测试/退化路径可不传）。 */
	context?: ContextBreakdown;
}

/** `reconcileModel` 的结果：该用的视图 + 仍需保留的本地权威值。 */
export interface ModelReconcile {
	view: SessionInfoView;
	/** undefined = ctx 已追上（或本来就没有待收敛的值）。 */
	override: ModelLike | undefined;
}

/**
 * 用本地权威值收敛刚切模型的视图（纯函数，不再藏在面板组件的私有字段里）。
 *
 * `ctx.model` 是实时值，但在 `setModel` 落地的同一 tick 里可能仍是旧值。于是：
 *
 *   - ctx 已追上 → 本地值作废（返回 undefined），否则「按 → 一直停在同一个模型」；
 *   - 未追上 → 用本地值覆盖显示，并把它在 `models` 里的下标一起改正；
 *   - 列表里找不到它 → 只改模型，下标保留（列表是「可切换集合」，未必含当前值）。
 *
 * 三条规则以前分别散在 `refresh()` 的 if/else 里，而测试桩的 `ctx.model` 从不滞后，
 * 那个分支在测试里根本不可达；提成纯函数后才能直接钉住三种情况。
 *
 * **为什么"待收敛值"本身仍留在组件私有字段**（`info-panel.ts` 的 `modelOverride`）：
 * 它是**渲染状态**——面板一关就没了，跨面板/跨会话没有意义，也不属于任何域概念。
 * 把它包成一个小状态对象只会多一层没有任何行为的转发（Middle Man），而规则已经在
 * 本函数里；`refresh()` 现在只剩「跑一遍纯函数、把结果写回去」两行。
 * 这个判断记在工单 05 的 Comments 里，**没有**写成 ADR：它不满足「难以回退 /
 * 不写下来会让人困惑」的门槛，以后有人想包成对象时改回去也很便宜。
 */
export function reconcileModel(
	view: SessionInfoView,
	override: ModelLike | undefined,
): ModelReconcile {
	if (override === undefined) return { view, override: undefined };
	if (modelKey(view.model) === modelKey(override)) return { view, override: undefined };
	const index = view.models.findIndex((entry) => modelKey(entry) === modelKey(override));
	const patched = index >= 0
		? { ...view, model: override, modelIndex: index }
		: { ...view, model: override };
	return { view: patched, override };
}

/**
 * 取一份上下文拆分快照。
 *
 * 投影/用量都可能在旧版 pi、测试桩或刚压缩完时不可用，这里全部容错：拿不到
 * 就返回 undefined，面板只是少一段，不影响其它行。
 */
function collectContextBreakdown(ctx: ExtensionContext): ContextBreakdown | undefined {
	try {
		const projection = (
			ctx.sessionManager as unknown as {
				buildSessionProjection?(): { messages: unknown[] };
			}
		).buildSessionProjection?.();
		if (projection === undefined) return undefined;
		// 与状态栏/信息条共用同一份缓存（`getContextUsage()` 会重建整条投影）。
		const usage = typeof ctx.getContextUsage === "function" ? contextUsageCached(ctx) : undefined;
		return contextBreakdown(projection.messages as ContextMessageLike[], usage);
	} catch {
		return undefined;
	}
}

export function collectSessionInfoView(
	ctx: ExtensionContext,
	thinking: string,
	resources: SessionResources,
	now = Date.now(),
): SessionInfoView {
	const model = ctx.model as unknown as ModelLike | undefined;
	const branch = ctx.sessionManager.getBranch() as unknown as readonly StatEntryLike[];

	const scoped = (ctx.scopedModels ?? []).map((entry) => entry.model as unknown as ModelLike);
	const available = (ctx.modelRegistry?.getAvailable?.() ?? []) as unknown as ModelLike[];
	const seen = new Set<string>();
	const models: ModelLike[] = [];
	for (const candidate of [...scoped, ...available]) {
		if (!candidate) continue;
		const key = modelKey(candidate);
		if (seen.has(key)) continue;
		seen.add(key);
		models.push(candidate);
	}
	const currentKey = modelKey(model);
	const modelIndex = models.findIndex(
		(entry) => modelKey(entry) === currentKey,
	);

	// 会话存档位置（测试桩/旧版可能没有这两个方法，缺失就当没有）。
	const manager = ctx.sessionManager as unknown as {
		getSessionFile?(): string | undefined;
		getSessionDir?(): string;
	};
	let sessionFile: string | undefined;
	let sessionDir: string | undefined;
	try {
		sessionFile = manager.getSessionFile?.();
	} catch {
		sessionFile = undefined;
	}
	try {
		sessionDir = manager.getSessionDir?.();
	} catch {
		sessionDir = undefined;
	}

	return {
		model,
		thought: thinking,
		sessionName: ctx.sessionManager.getSessionName() ?? "",
		cwd: ctx.sessionManager.getCwd() || ctx.cwd,
		sessionFile,
		sessionDir,
		// 时长 = 会话创建 → 现在（比 wallMs 的"首条→最后一条"更贴近"开了多久"）。
		stats: sessionStatsComputer(
			branch,
			now,
			sessionCreatedAt(ctx.sessionManager as unknown as { getHeader?(): { timestamp?: string } | null }),
		),
		entryCount: branch.length,
		resources,
		models,
		modelIndex,
		usageByKind: usageByKindComputer(branch),
		context: collectContextBreakdown(ctx),
	};
}

/** 单元格 → 文本（标签补到 LABEL_WIDTH）。 */
function cellText(cell: Cell, theme: Theme): string {
	const pad = " ".repeat(Math.max(2, LABEL_WIDTH - visibleWidth(cell.label)));
	// 空标签只留空白列：不输出一对无用的色码（"创建"的第二行用空标签对齐）。
	const label = cell.label === "" ? "" : theme.fg("muted", cell.label);
	return `${label}${pad}${cell.value}`;
}

/** 占比条的字形（1/8 精度；左对齐块元素，拼接处不会有缝）。 */
const BAR_EIGHTHS = ["", "\u258F", "\u258E", "\u258D", "\u258C", "\u258B", "\u258A", "\u2589"] as const;

/**
 * 把 `share`（0~1）画成 `cells` 列宽的条。
 * 除整格 `█` 外，末尾用 1/8 块补齐，占用率变化是"平滑长一点"，不会一格一格跳。
 */
function shareBar(share: number, cells: number): string {
	if (cells <= 0) return "";
	const clamped = Math.max(0, Math.min(1, share));
	const eighths = Math.round(clamped * cells * 8);
	const full = Math.floor(eighths / 8);
	const rest = eighths % 8;
	return "\u2588".repeat(full) + BAR_EIGHTHS[rest];
}

/** 分项百分比：0 → `0%`，不足 0.1 显 ` <0.1% `（避免一整列 0.0%）。 */
function formatPartPercent(percent: number): string {
	if (percent <= 0) return "0%";
	if (percent < 0.1) return "<0.1%";
	return `${percent.toFixed(1)}%`;
}

/** 多格并排：先按等宽分，最后一格吃掉余量。 */
function cellsLine(cells: Cell[], width: number, theme: Theme): string {
	if (cells.length === 1) return truncateToWidth(IND + cellText(cells[0]!, theme), width, "");
	const share = Math.floor((width - CELL_GAP * (cells.length - 1)) / cells.length);
	const parts: string[] = [];
	let used = 0;
	for (let i = 0; i < cells.length; i++) {
		const budget = i === cells.length - 1 ? Math.max(0, width - used) : Math.max(0, share);
		const text = truncateToWidth(cellText(cells[i]!, theme), budget, "…");
		parts.push(text);
		used += visibleWidth(text) + CELL_GAP;
	}
	return truncateToWidth(IND + parts.join(" ".repeat(CELL_GAP)), width, "");
}

/** 可编辑行：焦点行前面加 ▸，标签与值都用强调色。 */
/** `fieldRow` 的参数（以前是 10 个位置参数，调用点里混排的 `false`/`""`/`0` 极易错位）。 */
export interface FieldRowOptions {
	cell: Cell;
	field: EditableField;
	focus?: EditableField;
	editing?: boolean;
	draft?: string;
	cursor?: number;
	theme: Theme;
	width: number;
	arrows?: boolean;
	selectAll?: boolean;
}

function fieldRow(options: FieldRowOptions): {
	text: string;
	arrowsCol?: number;
	valueCol?: number;
	minWidth?: number;
} {
	const {
		cell,
		field,
		focus,
		editing = false,
		draft = "",
		cursor = 0,
		theme,
		width,
		arrows = false,
		selectAll = false,
	} = options;
	const focused = focus === field;
	const pad = " ".repeat(Math.max(2, LABEL_WIDTH - visibleWidth(cell.label)));
	// 颜色全部走主题 token（system 主题下就是终端自己的配色），不再写死灰阶。
	const mark = focused ? theme.fg("accent", FOCUS_MARK) : " ";
	const label = focused ? theme.fg("accent", cell.label) : theme.fg("muted", cell.label);

	// 右侧箭头区（鼠标可点；键盘 ←→ 等价）
	const arrowText = arrows ? theme.fg(focused ? "accent" : "muted", ARROW_ZONE) : "";
	const arrowWidth = visibleWidth(ARROW_ZONE);
	// 值先给箭头让位：箭头是固定短语，值可以被截断
	const fixed =
		visibleWidth(mark) + visibleWidth(label) + pad.length + (arrows ? arrowWidth + 1 : 0);
	const valueBudget = Math.max(4, width - fixed);
	const valueCol = visibleWidth(mark) + visibleWidth(label) + pad.length;

	let value = cell.value;
	if (editing) {
		// 文本编辑：光标用一条细竖线表示（不闪烁，避免额外定时器）。
		// 草稿超过可见宽度时做水平滚动窗口，保证光标始终可见（否则改名时
		// 长名字会把光标和正在输入的部分截到右边看不见）。
		const chars = Array.from(draft);
		if (selectAll && chars.length > 0) {
			// 全选态：反显整段（下一次输入就整体替换）
			value = `${SELECT_ALL_ON}${theme.fg("text", chars.join(""))}${SELECT_ALL_OFF}${theme.fg("accent", "▏")}`;
		} else {
			let start = 0;
			if (visibleWidth(draft) + 1 > valueBudget) {
				let used = 1;
				start = cursor;
				while (start > 0) {
					const charWidth = visibleWidth(chars[start - 1]!);
					if (used + charWidth > valueBudget) break;
					used += charWidth;
					start -= 1;
				}
			}
			let end = cursor;
			let used = 1;
			for (let i = start; i < cursor; i++) used += visibleWidth(chars[i]!);
			while (end < chars.length) {
				const charWidth = visibleWidth(chars[end]!);
				if (used + charWidth > valueBudget) break;
				used += charWidth;
				end += 1;
			}
			const before = chars.slice(start, cursor).join("");
			const after = chars.slice(cursor, end).join("");
			value = `${theme.fg("text", before)}${theme.fg("accent", "▏")}${theme.fg("text", after)}`;
		}
	} else if (focused) {
		value = theme.fg("accent", stripAnsi(cell.value));
	}

	const valueText = truncateToWidth(value, valueBudget, "…");

	const left = `${mark}${label}${pad}${valueText}`;
	if (!arrows) return { text: truncateToWidth(left, width, "…"), valueCol };

	// 箭头右对齐；但"自然宽度"只算到箭头为止（否则整行会被撑满、弹窗跟着变宽）
	const natural = visibleWidth(left) + arrowWidth + 1;
	const gap = Math.max(1, width - visibleWidth(left) - arrowWidth);
	const text = truncateToWidth(`${left}${" ".repeat(gap)}${arrowText}`, width, "…");
	const arrowsCol = Math.max(0, visibleWidth(left) + gap);
	return { text, arrowsCol, valueCol, minWidth: natural };
}



export interface BuildOptions {
	focus?: EditableField;
	editing?: boolean;
	/** 双击改名后的"全选"状态：渲染成反显，第一次输入即整体替换 */
	selectAll?: boolean;
	draft?: string;
	cursor?: number;
	/** 内联下拉：插在指定字段行之后（行文本已由 SelectList 渲染好）。 */
	dropdown?: { after: EditableField; lines: string[] };
	/** 量宽度时假装"总是有箭头"，避免切换模型后面板变窄。 */
	forceArrows?: boolean;
}

/** 组装面板内容行（不含边框）。 */
export function buildSessionInfoRows(
	view: SessionInfoView,
	theme: Theme,
	width: number,
	options: BuildOptions = {},
): ContentRow[] {
	const stats = view.stats;
	const inner = Math.max(1, width);
	const plain = (value: string) => theme.fg("text", value);
	const focused = options.focus;

	// 思考档位不再单独上色：与其它值一样走主题的 text 色。
	const thoughtValue = plain(view.thought);
	const levelCount = supportedThinkingLevels(view.model).length;

	// 当前模型可能不在可切换列表里（例如没配凭据），此时显示真实模型而不是列表首项
	const listed = view.models[view.modelIndex];
	const current = view.model;
	const sameAsListed =
		listed && current && listed.provider === current.provider && listed.id === current.id;
	const model = current && !sameAsListed ? current : (listed ?? current);
	const modelValue = plain(modelLabel(model));
	const nameValue = view.sessionName ? plain(view.sessionName) : theme.fg("muted", "未命名");

	// 「加载」区的值：空 → `--`；有名字就 ` · ` 连接（截断交给 cellsLine）。
	const loadedValue = (names: readonly string[]): string =>
		names.length === 0 ? theme.fg("muted", "--") : plain(names.join(" · "));

	const rows: ContentRow[] = [];

	// ---- 概览（可改项 + 只读汇总） ----
	// 可编辑行统一用 fieldRow：右侧带 ‹ › 点击箭头（键盘 ←→ 等价）
	const pushField = (
		row: { text: string; arrowsCol?: number; valueCol?: number },
		field: EditableField,
	) => {
		rows.push({ ...row, field });
		if (options.dropdown?.after === field) {
			for (const line of options.dropdown.lines) rows.push({ text: line, dropdown: true });
		}
	};

	rows.push({ text: `${IND}${theme.fg("dim", "概览")}` });
	pushField(
		fieldRow({
			cell: { label: "模型", value: modelValue },
			field: "model",
			focus: focused,
			theme,
			width: inner,
			arrows: options.forceArrows === true || view.models.length > 1,
		}),
		"model",
	);
	pushField(
		fieldRow({
			cell: { label: "思考", value: thoughtValue },
			field: "thinking",
			focus: focused,
			theme,
			width: inner,
			arrows: options.forceArrows === true || levelCount > 1,
		}),
		"thinking",
	);
	pushField(
		fieldRow({
			cell: { label: "会话", value: nameValue },
			field: "name",
			focus: focused,
			editing: options.editing === true && focused === "name",
			draft: options.draft ?? view.sessionName,
			cursor: options.cursor ?? 0,
			theme,
			width: inner,
			selectAll: options.selectAll === true,
		}),
		"name",
	);
	// 会话**创建时间**（绝对时刻）：一行放不下（`2026年11月19日 10时00分00秒` 在
	// 窄面板里会被截断），所以拆两行——日期一行、时刻一行。
	// 拿不到创建时间时退回相对时长（wallMs），此时只占一行。
	if (stats.createdAt > 0) {
		rows.push({
			text: cellsLine(
				[{ label: "创建", value: plain(formatDateOnly(stats.createdAt)) }],
				inner,
				theme,
			),
		});
		rows.push({
			text: cellsLine(
				[
					{ label: "", value: plain(formatTimeOnly(stats.createdAt)) },
					{ label: "分支", value: plain(`${view.entryCount} 条目`) },
				],
				inner,
				theme,
			),
		});
	} else {
		rows.push({
			text: cellsLine(
				[
					{ label: "创建", value: plain(formatDuration(stats.wallMs)) },
					{ label: "分支", value: plain(`${view.entryCount} 条目`) },
				],
				inner,
				theme,
			),
		});
	}
	rows.push({
		text: cellsLine(
			[
				{
					label: "目录",
					value: plain(shortenPathLine(formatCwd(view.cwd), Math.max(8, inner - LABEL_WIDTH))),
				},
			],
			inner,
			theme,
		),
	});
	// 会话存档位置（jsonl 文件；新会话首次写入前退回显示目录）。
	const sessionLocation = view.sessionFile ?? view.sessionDir;
	if (sessionLocation) {
		rows.push({
			text: cellsLine(
				[
					{
						label: "文件",
						value: plain(
							shortenPathLine(formatCwd(sessionLocation), Math.max(8, inner - LABEL_WIDTH)),
						),
					},
				],
				inner,
				theme,
			),
		});
	}
	// 费用与总 token（从状态栏移入）：一行两格，和「创建/分支」同样的两列布局。
	rows.push({
		text: cellsLine(
			[
				{ label: "费用", value: plain(`￥${(stats.cost * USD_TO_CNY).toFixed(2)}`) },
				{ label: "Total", value: plain(formatTokens(stats.totalTokens)) },
			],
			inner,
			theme,
		),
	});
	// 累计用时（activeMs：用户提问→该轮最后一条，真正在生成/执行的时间）与轮次
	// （turnCount）。这两项以前只算不显（A3），现在真正用起来；注意不要在这里
	// 再显示“会话时长（sessionAgeMs）”——创建时间那行已经给了绝对时刻，
	// 相对时长会与之重复（tests 明确钉了“createdAt 存在时不显示相对时长”）。
	rows.push({
		text: cellsLine(
			[
				{ label: "用时", value: plain(formatDuration(stats.activeMs)) },
				{ label: "轮次", value: plain(`${stats.turnCount} 轮`) },
			],
			inner,
			theme,
		),
	});
	// 费用来源：外部用量（`pi.appendUsage()` 的子代理 / cache_warm 等）按 kind 拆分。
	// 只列 `type:"usage"` 的部分；消息自带用量已包含在总费用里，不重复归属。
	if (view.usageByKind && view.usageByKind.length > 0) {
		for (const item of view.usageByKind) {
			rows.push({
				text: cellsLine(
					[
						{
							label: USAGE_KIND_LABELS[item.kind] ?? item.kind,
							value: plain(
								`￥${(item.cost * USD_TO_CNY).toFixed(2)} · ${item.count} 次`,
							),
						},
					],
					inner,
					theme,
				),
			});
		}
	}
	rows.push({ text: "" });

	// ---- 上下文（占用按来源拆分） ----
	// 总量用 pi 的 `getContextUsage()`（与状态栏同一口径）；分项 token 是按字符
	// 估算后**归一化**到总量的（见 context-breakdown.ts），所以百分比加起来是 100%。
	const context = view.context;
	if (context !== undefined) {
		const percentText = context.percent === null ? "?" : `${context.percent.toFixed(1)}%`;
		const percentValue =
			context.percent === null
				? plain(percentText)
				: fg24(contextPercentRgb(context.percent), percentText);
		const totalText =
			context.total === null
				? `?/${formatTokens(context.contextWindow)}`
				: `${formatTokens(context.total)}/${formatTokens(context.contextWindow)}`;
		// 标题行自带总量：不再单独占一行。
		rows.push({
			text: `${IND}${theme.fg("dim", "上下文")}${IND}${plain(totalText)} ${percentValue}`,
		});
		// 按大小排序：先看"谁占得多"，0 值沉到最后（同样按固定顺序，不抖）。
		const sorted = [...context.parts].sort((a, b) => b.tokens - a.tokens);
		const maxTokens = sorted[0]?.tokens ?? 0;
		// 标签列固定宽度：最长的标签是「系统提示词 / 项目上下文 / 技能提示词 / 扩展提示词」(10 列)。
		const labelColumn = 10;
		const barCells = Math.max(0, inner - (IND.length + labelColumn + 2 + 5 + 1 + 6 + 1));
		for (const part of sorted) {
			const labelPad = " ".repeat(Math.max(2, labelColumn - visibleWidth(part.label)));
			const tokensText = formatTokens(part.tokens).padStart(5);
			const percentText = formatPartPercent(part.percent).padStart(6);
			// 0 的项整行压暗（不是"没有这一项"，只是这轮没占用）。
			const empty = part.tokens === 0;
			const label = empty ? theme.fg("muted", part.label) : plain(part.label);
			const numbers = empty
				? theme.fg("muted", `${tokensText} ${percentText}`)
				: `${plain(tokensText)} ${theme.fg("muted", percentText)}`;
			// 条形长度按**最大分项**归一化（纯比例会让除了两个大项以外全是空的），
			// 百分比列才是真实占比。
			// 条形按分类色上色（一眼把"谁占的"和颜色对上）；长度按最大分项归一化。
			const bar =
				empty || maxTokens <= 0
					? ""
					: ` ${sgr(CONTEXT_PART_COLORS[part.key])}${shareBar(
							part.tokens / maxTokens,
							barCells,
						)}${RESET_FG}`;
			rows.push({ text: `${IND}${label}${labelPad}${numbers}${bar}` });
		}
		rows.push({ text: "" });
	}

	// ---- 加载（当前会话） ----
	rows.push({ text: `${IND}${theme.fg("dim", "加载")}` });
	rows.push({ text: cellsLine([{ label: "技能", value: loadedValue(view.resources.skills) }], inner, theme) });
	rows.push({ text: cellsLine([{ label: "扩展", value: loadedValue(view.resources.extensions) }], inner, theme) });
	rows.push({ text: cellsLine([{ label: "MCP", value: loadedValue(view.resources.mcp) }], inner, theme) });

	return rows.map((row) => ({ ...row, text: truncateToWidth(row.text, inner, "…") }));
}

/** 内容行 → 带边框的完整弹窗行（宽度 = inner + FRAME_EXTRA，必然居中可算）。 */
export function framePanel(
	rows: ContentRow[],
	inner: number,
	theme: Theme,
	title: string,
	hint: string,
	viewport: number,
	top: number,
): string[] {
	const total = inner + FRAME_EXTRA;
	// 边框 / 标题 / 提示全部走主题 token；正文颜色由各行自己带。
	const border = (text: string) => theme.fg("borderMuted", text);
	const muted = (text: string) => theme.fg("muted", text);

	const topFill = Math.max(0, total - 4 - visibleWidth(title) - 1);
	const titleLine = `${border("╭─")} ${theme.fg("accent", `${BOLD_ON}${title}${BOLD_OFF}`)}${border(
		` ${"─".repeat(topFill)}╮`,
	)}`;

	const position =
		rows.length > viewport
			? `  ${top + 1}-${Math.min(rows.length, top + viewport)}/${rows.length}`
			: "";
	// 提示过长时先截提示，否则会把底边撑宽。hint 可能自带成功/失败色；
	// position 单独用 muted，避免主题颜色一直延伸到右侧。
	const hintText = truncateToWidth(`${hint}${muted(position)}`, Math.max(0, total - 5), "…");
	const bottomFill = Math.max(0, total - 5 - visibleWidth(hintText));
	const bottomLine = `${border("╰─")} ${muted(hintText)}${border(` ${"─".repeat(bottomFill)}╯`)}`;

	const body = rows
		.slice(top, top + viewport)
		.map((row) => `${border("│")} ${fitToWidth(row.text, inner)} ${border("│")}`);

	return [titleLine, ...body, bottomLine];
}

/** 可见内容行数：终端行数扣掉上下边框（2）+ overlay margin（2）。 */
export function panelViewport(terminalRows: number, lineCount: number): number {
	// overlay 还有 margin:1 与 maxHeight:95%；留 4 行才能保证底边框（含 Esc 提示）
	// 不被 pi 的 maxHeight 截掉。
	const available = Math.max(1, terminalRows - 4);
	return Math.max(1, Math.min(lineCount, available));
}

/** 夹住滚动位置。 */
export function clampScroll(top: number, lineCount: number, viewport: number): number {
	return Math.max(0, Math.min(top, Math.max(0, lineCount - viewport)));
}

/** 内容宽度：取最长行，夹在 [MIN_INNER, MAX_INNER] 与终端宽度之间。 */
export function panelInnerWidth(maxRowWidth: number, terminalCols: number): number {
	// 内容"想要"多宽：够宽时至少 MIN_INNER，但不超过 MAX_INNER。
	const wanted = Math.max(MIN_INNER, Math.min(MAX_INNER, maxRowWidth));
	// 终端能给多宽：**允许窄于 MIN_INNER**（否则 <58 列的终端上面板会比终端还宽：
	// 全屏被 pi 静默裁掉右边、普通模式 pi-tui 直接抛 "exceeds terminal width"）。
	const byTerminal = Math.max(1, terminalCols - FRAME_EXTRA - TERMINAL_MARGIN);
	return Math.max(1, Math.min(wanted, byTerminal));
}

// ---- 组件 ------------------------------------------------------------------

export const HINT_IDLE = "Enter 列表/改名 · ←→ 快切 · r 刷新 · Esc 关闭";
export const HINT_EDITING = "输入名称 · Enter 保存 · Esc 取消";

/** 扫描失败 / 拿不到时的空清单。 */
export const EMPTY_RESOURCES: SessionResources = { skills: [], extensions: [], mcp: [] };

/** 扩展用 `pi.registerMcpServer()` 注册的 MCP 名单（老版本 pi 没有这个 API）。 */
