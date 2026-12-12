/**
 * 会话信息面板 —— 数据与纯渲染层（从 info-panel.ts 拆出，D4）
 *
 * 只放：数据采集（collectSessionInfoView）、纯渲染函数
 * （buildSessionInfoRows / framePanel / cellsLine / fieldRow …）、相关类型与常量、
 * 模块级增量统计器。组件本身（SessionInfoPanel、交互、注册入口）仍在 info-panel.ts。
 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { BOLD_OFF, BOLD_ON } from "./theme.ts";
import {
	fitToWidth,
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
	/** Git 分支名（打开面板时取；非仓库/失败时省略该行）。 */
	gitBranch?: string;
	stats: SessionStats;
	entryCount: number;
	/** 可切换的模型列表（scoped 优先）。 */
	models: ModelLike[];
	/** 模型下标（编辑用；当前模型不在列表里时为 -1）。 */
	modelIndex: number;
	/** 外部用量按 kind 的拆分（子代理 / cache_warm…）；无则省略。 */
	usageByKind?: UsageKindStat[];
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

export function collectSessionInfoView(
	ctx: ExtensionContext,
	thinking: string,
	gitBranch?: string,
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

	return {
		model,
		thought: thinking,
		sessionName: ctx.sessionManager.getSessionName() ?? "",
		cwd: ctx.sessionManager.getCwd() || ctx.cwd,
		gitBranch,
		// 时长 = 会话创建 → 现在（比 wallMs 的"首条→最后一条"更贴近"开了多久"）。
		stats: sessionStatsComputer(
			branch,
			now,
			sessionCreatedAt(ctx.sessionManager as unknown as { getHeader?(): { timestamp?: string } | null }),
		),
		entryCount: branch.length,
		models,
		modelIndex,
		usageByKind: usageByKindComputer(branch),
	};
}

/** 单元格 → 文本（标签补到 LABEL_WIDTH）。 */
function cellText(cell: Cell, theme: Theme): string {
	const pad = " ".repeat(Math.max(2, LABEL_WIDTH - visibleWidth(cell.label)));
	// 空标签只留空白列：不输出一对无用的色码（"创建"的第二行用空标签对齐）。
	const label = cell.label === "" ? "" : theme.fg("muted", cell.label);
	return `${label}${pad}${cell.value}`;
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

/** 数值行：标签左对齐、值右对齐到各自单元格的右缘（read-only 数值用）。 */
function numericCellsLine(cells: Cell[], width: number, theme: Theme): string {
	if (cells.length === 0) return "";
	const usable = Math.max(0, width - visibleWidth(IND));
	const share = Math.floor((usable - CELL_GAP * (cells.length - 1)) / cells.length);
	const parts: string[] = [];
	let used = 0;
	for (let i = 0; i < cells.length; i++) {
		const remainingGaps = CELL_GAP * (cells.length - 1 - i);
		const budget = i === cells.length - 1 ? Math.max(0, usable - used - remainingGaps) : Math.max(0, share);
		const cell = cells[i]!;
		const label = cell.label === "" ? "" : theme.fg("muted", cell.label);
		const pad = Math.max(2, budget - visibleWidth(cell.label) - visibleWidth(cell.value));
		parts.push(truncateToWidth(`${label}${" ".repeat(pad)}${cell.value}`, budget, "…"));
		if (i < cells.length - 1) used += budget + CELL_GAP;
		else used += budget;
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
	// 创建：日期 + 时刻同一行；拿不到创建时间时退回相对时长（wallMs）。
	if (stats.createdAt > 0) {
		rows.push({
			text: cellsLine(
				[
					{
						label: "创建",
						value: plain(`${formatDateOnly(stats.createdAt)} ${formatTimeOnly(stats.createdAt)}`),
					},
				],
				inner,
				theme,
			),
		});
	} else {
		rows.push({
			text: cellsLine(
				[{ label: "创建", value: plain(formatDuration(stats.wallMs)) }],
				inner,
				theme,
			),
		});
	}
	// 累计用时（activeMs：用户提问 → 该轮最后一条）与轮次/条目（数值行右对齐）。
	rows.push({
		text: numericCellsLine(
			[
				{ label: "用时", value: plain(formatDuration(stats.activeMs)) },
				{ label: "轮次", value: plain(`${stats.turnCount} 轮 · ${view.entryCount} 条目`) },
			],
			inner,
			theme,
		),
	});
	// Git 分支名：非仓库/取数失败时不显示这一行（工单 06 的口径）。
	if (view.gitBranch !== undefined) {
		rows.push({ text: cellsLine([{ label: "分支", value: plain(view.gitBranch) }], inner, theme) });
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
	// Token：输入不含缓存读写，Total 含缓存读写（与 SessionStats 口径一致）。
	rows.push({
		text: numericCellsLine(
			[
				{ label: "输入", value: plain(formatTokens(stats.inputTokens)) },
				{ label: "输出", value: plain(formatTokens(stats.outputTokens)) },
				{ label: "Total", value: plain(formatTokens(stats.totalTokens)) },
			],
			inner,
			theme,
		),
	});
	// 缓存：没出现过读写时整行 `--`，不误报 0%。
	const hitRate = stats.hasCache ? `${(stats.cacheHitRate ?? 0).toFixed(1)}%` : "--";
	rows.push({
		text: numericCellsLine(
			[
				{ label: "命中", value: plain(stats.hasCache ? formatTokens(stats.cacheReadTokens) : "--") },
				{ label: "写入", value: plain(stats.hasCache ? formatTokens(stats.cacheWriteTokens) : "--") },
				{ label: "命中率", value: plain(hitRate) },
			],
			inner,
			theme,
		),
	});
	rows.push({
		text: numericCellsLine(
			[{ label: "费用", value: plain(`￥${(stats.cost * USD_TO_CNY).toFixed(2)}`) }],
			inner,
			theme,
		),
	});
	// 费用来源：外部用量（`pi.appendUsage()` 的子代理 / cache_warm 等）按 kind 拆分。
	if (view.usageByKind && view.usageByKind.length > 0) {
		for (const item of view.usageByKind) {
			rows.push({
				text: cellsLine(
					[
						{
							label: USAGE_KIND_LABELS[item.kind] ?? item.kind,
							value: plain(`￥${(item.cost * USD_TO_CNY).toFixed(2)} · ${item.count} 次`),
						},
					],
					inner,
					theme,
				),
			});
		}
	}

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

/** 扩展用 `pi.registerMcpServer()` 注册的 MCP 名单（老版本 pi 没有这个 API）。 */
