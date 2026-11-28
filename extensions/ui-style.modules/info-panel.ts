/**
 * 十四、会话信息面板（`alt+i`）
 *
 * 一个带边框、自动居中的 overlay，分两段：
 *   - 「概览」：三项**可直接改**（会话名、模型、思考强度）+ 只读的会话总时长、
 *     分支规模与工作目录；
 *   - 「加载」：当前会话已经加载的技能 / 扩展 / MCP 清单。
 *
 * 为什么用 overlay 而不是再加一行状态栏：状态栏每帧都要重算/重绘，只能放最常
 * 看的几个数；这些"偶尔想确认/顺便改一下"的东西更适合按需弹出。overlay 独占
 * 键盘、关掉就消失，不占常驻空间。
 *
 * 数据口径：
 *   - 创建 → **会话创建时间**（绝对时刻，取自会话 header 时间戳；拿不到时退回 `wallMs`
 *     相对时长）；分支 → `computeSessionStats(getBranch())`（与状态栏同一份实现）；
 *   - 模型/思考 → `ctx.model` / `pi.getThinkingLevel()`；
 *   - 技能 / 扩展 / MCP → `collectSessionResources()`（startup.ts，与启动页共享
 *     扫描缓存；MCP 另读用户级/项目级 mcp.json 与 `pi.getMcpServers()`）；
 *   - 打开时取一次快照，按 `r` 重新取（不做常驻刷新，避免与 pi 的帧循环打架）。
 *     资源清单在**打开前**就 await 到手：面板宽度打开时定死（重绘纪律），
 *     若先开再异步填、长名单会被截进按空清单算出来的窄盒子里。
 *
 * 重绘纪律（避免闪烁）：
 *   - 面板宽高在打开时就定下来，内容变化只重排、不改盒子尺寸；
 *   - 操作结果画在底边框里（不新增内容行），高度不会跳；
 *   - 切换模型是异步的，期间**一帧都不重绘**（以前先画个 "…" 占位，
 *     底边框会闪一下），等 setModel 回来一次性更新。
 *
 * 编辑都是官方 setter，不碰任何配置文件：
 *   - 名称 → `pi.setSessionName()`
 *   - 模型 → `pi.setModel()`（返回 false 表示该 provider 没配凭据）
 *   - 思考 → `pi.setThinkingLevel()`（内部会 clamp 到模型支持的档位）
 * 因此改动**只对本次会话有效**，不会改 settings.json。
 */

import {
	fuzzyFilter,
	SelectList,
	truncateToWidth,
	visibleWidth,
	isKeyRelease,
	matchesKey,
	type Component,
	type SelectItem,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { getSelectListTheme, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
	BAD_RED,
	BOLD_OFF,
	BOLD_ON,
	DIM_GRAY,
	fg24,
	fitToWidth,
	formatCwd,
	shortenPathLine,
	formatDateOnly,
	formatDuration,
	formatTimeOnly,
	formatTokens,
	MUTED,
	OK_GREEN,
	RESET_FG,
	SKY_BLUE,
	stripAnsi,
	WARN_YELLOW,
} from "./core.ts";
import { supportedThinkingLevels, THINKING_COLORS } from "./levels.ts";
import { computeSessionStats, sessionCreatedAt, type SessionStats } from "./session-stats.ts";
import { collectSessionResources, type SessionResources } from "./startup.ts";

/** 弹窗宽度策略：内容宽度 = 最长一行，夹在 [MIN_INNER, max] 之间。 */
const MIN_INNER = 54; // 至少放得下底部提示（见 HINT_IDLE）
const MAX_INNER = 74;
/** 边框 + 左右各一列内边距。 */
const FRAME_EXTRA = 4;
/** 终端太窄时留出的余量（避免贴边）。 */
const TERMINAL_MARGIN = 4;

/** 标签列宽：两个全角字（4 列）+ 2 列间隔。 */
const LABEL_WIDTH = 6;
/** 同一行多格之间的间隔。 */
const CELL_GAP = 3;
/** 下拉列表最多同时显示多少项（超过就滚动）。 */
const DROPDOWN_MAX_VISIBLE = 8;
/** 下拉框内部左右各留一列。 */
const DROPDOWN_PAD = 2;
/** 模型/思考行右侧的点击箭头。 */
const ARROW_LEFT = "\u2039";
const ARROW_RIGHT = "\u203A";
const ARROW_ZONE = `${ARROW_LEFT} ${ARROW_RIGHT}`;
/** 下拉列表布局：模型 id 列窄一点，把宽度让给 provider/窗口说明。 */
const DROPDOWN_LAYOUT = { minPrimaryColumnWidth: 22, maxPrimaryColumnWidth: 24 };
/** 双击改名后的反显（SGR 7 / 27）。 */
const SELECT_ALL_ON = "\x1b[7m";
const SELECT_ALL_OFF = "\x1b[27m";

/** 可编辑的三项（Tab / ↑↓ 切换焦点）。 */
export type EditableField = "name" | "model" | "thinking";

const FIELDS: EditableField[] = ["name", "model", "thinking"];

const BORDER = `${DIM_GRAY}`;
const FOCUS_MARK = "\u25B8";
/** 内容行统一左缩进一列（与焦点标记 ▸ 同宽，焦点切换时文字不跳）。 */
const IND = " ";
/** framePanel 的正文行前缀 “│ ” 占 2 列；鼠标坐标是整行坐标，要补上它。 */
const ROW_PREFIX_WIDTH = 2;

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
	stats: SessionStats;
	entryCount: number;
	/** 当前会话已加载的技能 / 扩展 / MCP（startup.ts 的扫描口径）。 */
	resources: SessionResources;
	/** 可切换的模型列表（scoped 优先）。 */
	models: ModelLike[];
	/** 模型下标（编辑用；当前模型不在列表里时为 -1）。 */
	modelIndex: number;
}

export function collectSessionInfoView(
	ctx: ExtensionContext,
	thinking: string,
	resources: SessionResources,
	now = Date.now(),
): SessionInfoView {
	const model = ctx.model as unknown as ModelLike | undefined;
	const branch = ctx.sessionManager.getBranch() as unknown as Parameters<
		typeof computeSessionStats
	>[0];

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
		// 时长 = 会话创建 → 现在（比 wallMs 的"首条→最后一条"更贴近"开了多久"）。
		stats: computeSessionStats(
			branch,
			now,
			sessionCreatedAt(ctx.sessionManager as unknown as { getHeader?(): { timestamp?: string } | null }),
		),
		entryCount: branch.length,
		resources,
		models,
		modelIndex,
	};
}

/** 单元格 → 文本（标签补到 LABEL_WIDTH）。 */
function cellText(cell: Cell): string {
	const pad = " ".repeat(Math.max(2, LABEL_WIDTH - visibleWidth(cell.label)));
	// 空标签只留空白列：不输出一对无用的色码（"创建"的第二行用空标签对齐）。
	const label = cell.label === "" ? "" : `${MUTED}${cell.label}${RESET_FG}`;
	return `${label}${pad}${cell.value}`;
}

/** 多格并排：先按等宽分，最后一格吃掉余量。 */
function cellsLine(cells: Cell[], width: number): string {
	if (cells.length === 1) return truncateToWidth(IND + cellText(cells[0]!), width, "");
	const share = Math.floor((width - CELL_GAP * (cells.length - 1)) / cells.length);
	const parts: string[] = [];
	let used = 0;
	for (let i = 0; i < cells.length; i++) {
		const budget = i === cells.length - 1 ? Math.max(0, width - used) : Math.max(0, share);
		const text = truncateToWidth(cellText(cells[i]!), budget, "…");
		parts.push(text);
		used += visibleWidth(text) + CELL_GAP;
	}
	return truncateToWidth(IND + parts.join(" ".repeat(CELL_GAP)), width, "");
}

/** 可编辑行：焦点行前面加 ▸，标签与值都用强调色。 */
function fieldRow(
	cell: Cell,
	field: EditableField,
	focus: EditableField | undefined,
	editing: boolean,
	draft: string,
	cursor: number,
	theme: Theme,
	width: number,
	arrows: boolean,
	selectAll = false,
): { text: string; arrowsCol?: number; valueCol?: number; minWidth?: number } {
	const focused = focus === field;
	const pad = " ".repeat(Math.max(2, LABEL_WIDTH - visibleWidth(cell.label)));
	const mark = focused ? `${SKY_BLUE}${FOCUS_MARK}${RESET_FG}` : " ";
	const label = focused ? `${SKY_BLUE}${cell.label}${RESET_FG}` : `${MUTED}${cell.label}${RESET_FG}`;

	// 右侧箭头区（鼠标可点；键盘 ←→ 等价）
	const arrowText = arrows ? (focused ? `${SKY_BLUE}${ARROW_ZONE}${RESET_FG}` : `${MUTED}${ARROW_ZONE}${RESET_FG}`) : "";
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
			value = `${SELECT_ALL_ON}${theme.fg("text", chars.join(""))}${SELECT_ALL_OFF}${SKY_BLUE}▏${RESET_FG}`;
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
			value = `${theme.fg("text", before)}${SKY_BLUE}▏${RESET_FG}${theme.fg("text", after)}`;
		}
	} else if (focused) {
		value = `${SKY_BLUE}${stripAnsi(cell.value)}${RESET_FG}`;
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

	const thinkingColor = THINKING_COLORS[view.thought];
	const thoughtValue = thinkingColor
		? `${fg24(thinkingColor, view.thought)}${RESET_FG}`
		: plain(view.thought);
	const levelCount = supportedThinkingLevels(view.model).length;

	// 当前模型可能不在可切换列表里（例如没配凭据），此时显示真实模型而不是列表首项
	const listed = view.models[view.modelIndex];
	const current = view.model;
	const sameAsListed =
		listed && current && listed.provider === current.provider && listed.id === current.id;
	const model = current && !sameAsListed ? current : (listed ?? current);
	const modelValue = plain(modelLabel(model));
	const nameValue = view.sessionName ? plain(view.sessionName) : `${MUTED}未命名${RESET_FG}`;

	// 「加载」区的值：空 → `--`；有名字就 ` · ` 连接（截断交给 cellsLine）。
	const loadedValue = (names: readonly string[]): string =>
		names.length === 0 ? `${MUTED}--${RESET_FG}` : plain(names.join(" · "));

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

	rows.push({ text: `${IND}${DIM_GRAY}概览${RESET_FG}` });
	pushField(
		fieldRow(
			{ label: "模型", value: modelValue },
			"model",
			focused,
			false,
			"",
			0,
			theme,
			inner,
			options.forceArrows === true || view.models.length > 1,
		),
		"model",
	);
	pushField(
		fieldRow(
			{ label: "思考", value: thoughtValue },
			"thinking",
			focused,
			false,
			"",
			0,
			theme,
			inner,
			options.forceArrows === true || levelCount > 1,
		),
		"thinking",
	);
	pushField(
		fieldRow(
			{ label: "会话", value: nameValue },
			"name",
			focused,
			options.editing === true && focused === "name",
			options.draft ?? view.sessionName,
			options.cursor ?? 0,
			theme,
			inner,
			false,
			options.selectAll === true,
		),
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
			),
		});
		rows.push({
			text: cellsLine(
				[
					{ label: "", value: plain(formatTimeOnly(stats.createdAt)) },
					{ label: "分支", value: plain(`${view.entryCount} 条目`) },
				],
				inner,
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
		),
	});
	rows.push({ text: "" });

	// ---- 加载（当前会话） ----
	rows.push({ text: `${IND}${DIM_GRAY}加载${RESET_FG}` });
	rows.push({ text: cellsLine([{ label: "技能", value: loadedValue(view.resources.skills) }], inner) });
	rows.push({ text: cellsLine([{ label: "扩展", value: loadedValue(view.resources.extensions) }], inner) });
	rows.push({ text: cellsLine([{ label: "MCP", value: loadedValue(view.resources.mcp) }], inner) });

	return rows.map((row) => ({ ...row, text: truncateToWidth(row.text, inner, "…") }));
}

/** 内容行 → 带边框的完整弹窗行（宽度 = inner + FRAME_EXTRA，必然居中可算）。 */
export function framePanel(
	rows: ContentRow[],
	inner: number,
	title: string,
	hint: string,
	viewport: number,
	top: number,
): string[] {
	const total = inner + FRAME_EXTRA;

	const topFill = Math.max(0, total - 4 - visibleWidth(title) - 1);
	const titleLine = `${BORDER}╭─ ${SKY_BLUE}${BOLD_ON}${title}${BOLD_OFF}${RESET_FG}${BORDER} ${"─".repeat(topFill)}╮${RESET_FG}`;

	const position =
		rows.length > viewport
			? `  ${top + 1}-${Math.min(rows.length, top + viewport)}/${rows.length}`
			: "";
	// 提示过长时先截提示，否则会把底边撑宽。hint 可能自带成功/失败色；
	// position 单独用 MUTED，避免主题颜色一直延伸到右侧。
	const hintText = truncateToWidth(`${hint}${MUTED}${position}${RESET_FG}`, Math.max(0, total - 5), "…");
	const bottomFill = Math.max(0, total - 5 - visibleWidth(hintText));
	const bottomLine = `${BORDER}╰─ ${MUTED}${hintText}${RESET_FG}${BORDER} ${"─".repeat(bottomFill)}╯${RESET_FG}`;

	const body = rows
		.slice(top, top + viewport)
		.map((row) => `${BORDER}│${RESET_FG} ${fitToWidth(row.text, inner)} ${BORDER}│${RESET_FG}`);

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
	const byTerminal = Math.max(MIN_INNER, terminalCols - FRAME_EXTRA - TERMINAL_MARGIN);
	return Math.max(MIN_INNER, Math.min(MAX_INNER, byTerminal, Math.max(MIN_INNER, maxRowWidth)));
}

// ---- 组件 ------------------------------------------------------------------

const HINT_IDLE = "Enter 列表/改名 · ←→ 快切 · r 刷新 · Esc 关闭";
const HINT_EDITING = "输入名称 · Enter 保存 · Esc 取消";

/** 扫描失败 / 拿不到时的空清单。 */
const EMPTY_RESOURCES: SessionResources = { skills: [], extensions: [], mcp: [] };

/** 扩展用 `pi.registerMcpServer()` 注册的 MCP 名单（老版本 pi 没有这个 API）。 */
function mcpServersFromApi(pi: ExtensionAPI): string[] {
	try {
		const servers = pi.getMcpServers?.() ?? [];
		return servers.map((server) => server.name);
	} catch {
		return [];
	}
}

class SessionInfoPanel implements Component {
	private view: SessionInfoView;
	/** 「加载」区清单（技能/扩展/MCP）；打开时取，r 重扫。 */
	private resources: SessionResources;
	private focus: EditableField = "name";
	private editing = false;
	/** 双击改名：第一次输入/删除就整体替换 */
	private selectAll = false;
	private draft = "";
	private cursor = 0;
	private message: string | undefined;
	private busy = false;
	private top = 0;
	private rows: ContentRow[] = [];
	private width = 0;
	/** 当前打开的下拉（模型 / 思考）；undefined = 没开 */
	private dropdown: { field: EditableField; list: SelectList; query: string; all: SelectItem[] } | undefined;
	/** 下拉在整个面板行里占的区间 [start, end)，用于鼠标 hit-test */
	private dropdownRange: { start: number; end: number } | undefined;
	/** 箭头列（下拉打开时用来算 x 偏移） */
	private hits: { field?: EditableField; arrowsCol?: number; valueCol?: number }[] = [];
	/**
	 * 刚切换成功的模型。
	 * `ctx.model` 是实时值，但在 setModel 落地的同一 tick 里可能还是旧值；
	 * 记一份本地权威值，等 ctx 追上后自动失效，避免"按 → 一直停在同一个模型"。
	 */
	private modelOverride: ModelLike | undefined;

	private readonly theme: Theme;
	private readonly tui: TUI;
	private readonly pi: ExtensionAPI;
	private readonly ctx: ExtensionContext;
	private readonly done: () => void;
	private terminalRows: number;
	/** 面板已关闭：飞行中的异步回调不能再写状态/重绘。 */
	private closed = false;

	constructor(
		theme: Theme,
		tui: TUI,
		pi: ExtensionAPI,
		ctx: ExtensionContext,
		done: () => void,
		terminalRows: number,
		resources: SessionResources,
	) {
		this.theme = theme;
		this.tui = tui;
		this.pi = pi;
		this.ctx = ctx;
		this.done = done;
		this.terminalRows = terminalRows;
		this.resources = resources;
		this.view = collectSessionInfoView(ctx, pi.getThinkingLevel(), resources);
	}

	invalidate(): void {
		this.width = 0;
	}

	render(width: number): string[] {
		// resize 后 alt-screen 的行数会变；用最新值，否则底边框会被截掉。
		const liveRows = (this.tui as unknown as { terminal?: { rows?: number } }).terminal?.rows;
		if (typeof liveRows === "number" && liveRows > 0) this.terminalRows = liveRows;
		// 宽度固定用 overlay 给的值（打开时已按内容算好）：内容变化只重排，不改盒子宽度，
		// 否则换模型后盒子会变窄并在弹窗里左移。
		const effective = Math.max(FRAME_EXTRA + 1, width);
		if (this.width !== effective) {
			this.width = effective;
			this.rebuild();
		}
		const viewport = panelViewport(this.terminalRows, this.rows.length);
		this.revealFocus(viewport);
		// 底边框文案：编辑态 > 最近一次操作结果 > 默认提示。
		// 切换模型是异步的，这期间**不打断**当前文案（以前会闪一下 "…"）。
		const hint = this.editing ? HINT_EDITING : (this.message ?? HINT_IDLE);
		return framePanel(this.rows, this.width - FRAME_EXTRA, "会话信息", hint, viewport, this.top);
	}

	/** 组件希望占的宽度（含边框）：由内容最长行决定，供 overlayOptions 居中。 */
	preferredWidth(): number {
		return this.desiredWidth();
	}

	/** 弹窗希望占多宽：内容最长行决定，夹在上下限之间。 */
	private desiredWidth(): number {
		const cols = (this.tui as unknown as { terminal?: { columns?: number } }).terminal?.columns ?? 100;
		// 先用一个足够宽的宽度排一遍，量出最长行。
		// 注意：箭头按"总是存在"算——否则切到只有 off 的模型时，思考行失去箭头、
		// 面板变窄，看起来像位置在跳。
		const probe = buildSessionInfoRows(this.view, this.theme, MAX_INNER, {
			...this.buildOptions(MAX_INNER),
			forceArrows: true,
		});
		const widest = probe.reduce(
			(max, row) => Math.max(max, row.minWidth ?? visibleWidth(row.text)),
			0,
		);
		return panelInnerWidth(widest, cols) + FRAME_EXTRA;
	}

	private buildOptions(inner: number): BuildOptions {
		const dropdown = this.dropdown
			? { after: this.dropdown.field, lines: this.dropdownLines(inner) }
			: undefined;
		return {
			focus: this.focus,
			editing: this.editing,
			selectAll: this.selectAll,
			draft: this.draft,
			cursor: this.cursor,
			dropdown,
		};
	}

	/** 下拉内部宽度（两边留白 + 边框） */
	private dropdownInner(inner: number): number {
		// 内容区 = inner - (左右各 DROPDOWN_PAD + 两边边框 + 两个内空格)
		// = inner - 6；dropdownLines 的 total 也按这个值算，保证顶/中/底等宽。
		return Math.max(1, inner - DROPDOWN_PAD * 2 - 2);
	}

	/**
	 * 把 SelectList 渲染成"带框的一小段内容行"：
	 * 顶边 + 选中项 + 底边（底边里嵌操作提示和位置）。
	 */
	private dropdownLines(inner: number): string[] {
		const state = this.dropdown;
		if (!state) return [];
		const boxInner = this.dropdownInner(inner);
		const body = state.list.render(boxInner);
		const total = boxInner + DROPDOWN_PAD * 2 + 2;
		const left = " ".repeat(DROPDOWN_PAD);
		const topFill = Math.max(0, total - 4);
		const lines: string[] = [`${BORDER}${left}╭${"─".repeat(topFill)}╮${RESET_FG}`];
		for (const line of body) {
			lines.push(
				`${BORDER}${left}│${RESET_FG} ${fitToWidth(line, boxInner)} ${BORDER}│${RESET_FG}`,
			);
		}
		const hint = state.query ? ` 过滤：${state.query}` : " ↑↓ 选择 · 输入过滤 · Enter 确认 · Esc 取消";
		const hintText = truncateToWidth(hint, Math.max(0, total - 5), "…");
		const bottomFill = Math.max(0, total - 5 - visibleWidth(hintText));
		lines.push(
			`${BORDER}${left}╰─${MUTED}${hintText}${RESET_FG}${BORDER}${"─".repeat(bottomFill)}╯${RESET_FG}`,
		);
		return lines;
	}

	private rebuild(): void {
		const inner = Math.max(1, this.width - FRAME_EXTRA);
		this.rows = buildSessionInfoRows(this.view, this.theme, inner, this.buildOptions(inner));
		this.hits = this.rows.map((row) => ({
			field: row.field,
			arrowsCol: row.arrowsCol,
			valueCol: row.valueCol,
		}));
		// 下拉占的行区间（紧跟字段行之后，行上有 dropdown 标记）
		let start = -1;
		let end = -1;
		for (let i = 0; i < this.rows.length; i++) {
			if (!this.rows[i]!.dropdown) continue;
			if (start < 0) start = i;
			end = i + 1;
		}
		this.dropdownRange = start >= 0 ? { start, end } : undefined;
	}

	/**
	 * 焦点行（及其内联下拉）始终留在可见窗口里。
	 *
	 * 只看焦点行是不够的：下拉是**跟在焦点行后面**的几行，终端行数少时
	 * （viewport 5、下拉 3 项）整个下拉会落到视口外，用户看不到自己打开的东西。
	 */
	private revealFocus(viewport: number): void {
		const index = this.rows.findIndex((row) => row.field === this.focus);
		if (index < 0) return;
		// 该行后面是否挂着下拉？有就把下拉末尾也算进"必须可见"的范围。
		const range = this.dropdownRange;
		const last = range && range.start > index ? Math.max(index, range.end - 1) : index;
		if (index < this.top) this.top = index;
		else if (last >= this.top + viewport) this.top = last - viewport + 1;
		this.top = clampScroll(this.top, this.rows.length, viewport);
	}

	handleInput(data: string): void {
		if (isKeyRelease(data)) return;
		// 切换模型期间输入被 busy 挡住；但 Esc/q 仍应能关闭面板，不能让用户被困住。
		// 注意不能放在 dropdown 之前处理，否则 Esc 会关掉整个面板而不是先收起下拉。
		if (this.busy) {
			if (matchesKey(data, "escape") || data === "q" || data === "Q") this.close();
			return;
		}

		// 下拉打开时，按键先交给 SelectList（↑↓/PgUp/PgDn/Enter/Esc 它自己处理）
		if (this.dropdown) {
			if (this.handleDropdownInput(data)) return;
		}

		if (this.editing) {
			this.handleEditInput(data);
			return;
		}

		if (matchesKey(data, "escape") || data === "q" || data === "Q") {
			this.close();
			return;
		}
		if (matchesKey(data, "tab")) {
			this.moveFocus(1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "shift+tab")) {
			this.moveFocus(-1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "up") || data === "k") {
			this.moveFocus(-1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "down") || data === "j") {
			this.moveFocus(1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "return")) {
			if (this.focus === "name") this.startEditing();
			else this.openDropdown(this.focus);
			return;
		}
		if (matchesKey(data, "right") || matchesKey(data, "left")) {
			// 会话名没有"快切"的概念：cycle 对 name 直接 return，
			// 这里给个提示，避免按 ←→ 看起来静默无反应。
			if (this.focus === "name") {
				this.message = `${MUTED}Enter 改名，Tab 切换字段${RESET_FG}`;
				this.requestRender();
				return;
			}
			const direction = matchesKey(data, "right") ? 1 : -1;
			void this.cycle(direction);
			return;
		}
		if (data === "r" || data === "R") {
			// 同步快照（时长/分支/会话名…）立即生效；资源清单重扫是异步的，回来再补一次。
			// refresh() 会读 ctx 的守卫 getter（/reload 后会抛，见 withBusy）：
			// 这里不兜底的话，异常会从 handleInput 冒到 pi 的按键分发里。
			try {
				this.refresh();
			} catch (error) {
				this.message = `${fg24(BAD_RED, `× ${String(error)}`)}${RESET_FG}`;
				this.requestRender();
			}
			void this.refreshResources();
			return;
		}
	}

	// ---- 下拉（模型 / 思考） -------------------------------------------------

	/** 旧版 pi / 测试桩可能没有 isIdle：拿不到就按空闲处理（与 editor.ts 一致）。 */
	private isIdle(): boolean {
		try {
			return typeof this.ctx.isIdle === "function" ? this.ctx.isIdle() : true;
		} catch {
			return true;
		}
	}

	/** 模型 / 思考的可选项（label 给列表显示，value 给回写时定位）。 */
	private dropdownItems(field: EditableField): SelectItem[] {
		if (field === "model") {
			return this.view.models.map((model) => {
				const ctxWindow = model.contextWindow ? ` · ${formatTokens(model.contextWindow)}` : "";
				const reasoning = model.reasoning ? " · ⚡" : "";
				return {
					value: modelKey(model),
					label: model.id,
					description: `${model.provider}${ctxWindow}${reasoning}`,
				};
			});
		}
		const levels = supportedThinkingLevels(this.view.model);
		const notes: Record<string, string> = {
			off: "不思考",
			minimal: "最少",
			low: "低",
			medium: "中",
			high: "高",
			xhigh: "很高",
			max: "最大",
		};
		return levels.map((level) => ({
			value: level,
			label: level,
			description: notes[level] ?? "",
		}));
	}

	private openDropdown(field: EditableField): void {
		if (field === "name") return;
		if (!this.isIdle()) {
			this.message = `${WARN_YELLOW}⚠ 正在生成，等这一轮结束再切换${RESET_FG}`;
			this.requestRender();
			return;
		}
		const all = this.dropdownItems(field);
		if (all.length === 0) {
			this.message = `${WARN_YELLOW}⚠ 没有可选项${RESET_FG}`;
			this.requestRender();
			return;
		}
		const maxVisible = Math.max(3, Math.min(DROPDOWN_MAX_VISIBLE, this.terminalRows - 16));
		const list = new SelectList(all, maxVisible, getSelectListTheme(), DROPDOWN_LAYOUT);
		const currentKey =
			field === "model"
				? modelKey(this.view.model)
				: this.view.thought;
		const currentIndex = all.findIndex((item) => item.value === currentKey);
		if (currentIndex >= 0) list.setSelectedIndex(currentIndex);
		this.attachListHandlers(list, field);
		this.focus = field;
		this.dropdown = { field, list, query: "", all };
		this.message = undefined;
		this.requestRender();
	}

	/** 下拉打开时的按键：导航键交给 SelectList，其余可打印字符当过滤词。 */
	private handleDropdownInput(data: string): boolean {
		const state = this.dropdown;
		if (!state) return false;

		// Tab 关掉下拉并把焦点交回外层（方便继续 Tab 走）
		if (matchesKey(data, "tab") || matchesKey(data, "shift+tab")) {
			this.dropdown = undefined;
			this.requestRender();
			return false;
		}

		const isNav =
			matchesKey(data, "up") ||
			matchesKey(data, "down") ||
			matchesKey(data, "pageup") ||
			matchesKey(data, "pagedown") ||
			matchesKey(data, "return") ||
			matchesKey(data, "escape") ||
			data === "\x03";
		if (isNav) {
			state.list.handleInput(data);
			if (this.dropdown) this.requestRender();
			return true;
		}

		if (matchesKey(data, "backspace")) {
			if (state.query) {
				// 按 code point 退，不然末尾是 emoji 时会切出半个代理对。
				state.query = Array.from(state.query).slice(0, -1).join("");
				this.applyDropdownFilter(state);
				this.requestRender();
			}
			return true;
		}

		// 粘贴：抽出括起来的正文当过滤词
		const pasted = /\x1b\[20[01]~([\s\S]*)\x1b\[20[12]~/.exec(data);
		if (pasted) {
			const text = pasted[1]!.replace(/[\x00-\x1f\x7f]/g, "");
			if (text) {
				state.query += text;
				this.applyDropdownFilter(state);
				this.requestRender();
			}
			return true;
		}

		// 其余以 ESC 开头的都是功能键序列（方向键变体、Home/End…）：一律忽略，
		// 否则会把 "[C" 这种尾巴当成过滤词。
		if (data.startsWith("\x1b")) return true;

		const printable = data.replace(/[\x00-\x1f\x7f]/g, "");
		if (!printable) return true;
		state.query += printable;
		this.applyDropdownFilter(state);
		this.requestRender();
		return true;
	}

	private applyDropdownFilter(state: NonNullable<typeof this.dropdown>): void {
		const previous = state.list.getSelectedItem()?.value;
		const items = state.query
			? fuzzyFilter(state.all, state.query, (item) => `${item.value} ${item.description ?? ""}`)
			: state.all;
		const maxVisible = Math.max(3, Math.min(DROPDOWN_MAX_VISIBLE, this.terminalRows - 16));
		// 过滤无匹配时保留空列表（SelectList 会显示 No matching），**不能**回退到
		// state.all——否则 Enter 会误切到当前高亮项。
		const list = new SelectList(items, maxVisible, getSelectListTheme(), DROPDOWN_LAYOUT);
		if (previous !== undefined) {
			const index = items.findIndex((item) => item.value === previous);
			if (index >= 0) list.setSelectedIndex(index);
		}
		this.attachListHandlers(list, state.field);
		state.list = list;
	}

	/**
	 * 给 SelectList 挂上确认 / 取消回调（openDropdown 与 applyDropdownFilter 共用）。
	 * onSelect 里先同步置 busy：busy 要等 applyChoice 的异步函数体执行才置的话，
	 * 连按 Enter 可以重入（applyChoice 结束时会自己复位 busy=false）。
	 */
	private attachListHandlers(list: SelectList, field: EditableField): void {
		list.onSelect = (item) => {
			this.dropdown = undefined;
			this.message = undefined;
			this.busy = true;
			this.requestRender(); // 先把列表收起来
			void this.applyChoice(field, item.value);
		};
		list.onCancel = () => {
			this.dropdown = undefined;
			this.requestRender();
		};
	}

	/**
	 * 「busy=true → try/catch 设置 message → busy=false → refresh(false)」的统一壳。
	 * run 返回成功文案，抛错时统一写成红色 × 提示。
	 * 思考档位这种同步操作也走它：busy 开关一开一关对同步路径无害。
	 */
	private async withBusy(run: () => Promise<string> | string): Promise<void> {
		this.busy = true;
		try {
			this.message = await run();
		} catch (error) {
			this.message = `${fg24(BAD_RED, `× ${String(error)}`)}${RESET_FG}`;
		}
		this.busy = false;
		if (this.closed) return;
		// refresh 会读 ctx 的守卫 getter（/reload 后会抛），必须自己兜底，
		// 否则 void 调用会变成 unhandled rejection 把 pi 进程带走。
		try {
			this.refresh(false);
		} catch (error) {
			this.message = `${fg24(BAD_RED, `× ${String(error)}`)}${RESET_FG}`;
			this.requestRender();
		}
	}

	/** 应用下拉选择（模型 → setModel，思考 → setThinkingLevel）。 */
	private async applyChoice(field: EditableField, value: string): Promise<void> {
		if (field === "model") {
			const target = this.view.models.find((model) => modelKey(model) === value);
			if (!target) {
				// 找不到目标：onSelect 里已置 busy，这里要复位
				this.busy = false;
				this.requestRender();
				return;
			}
			// 先不渲染：setModel 是异步的，中途重绘会让底边框闪一下
			await this.withBusy(async () => {
				const ok = await this.pi.setModel(
					target as unknown as Parameters<ExtensionAPI["setModel"]>[0],
				);
				// ctx.model 追上前用本地权威值（副作用必须留在 run 里）
				if (ok) this.modelOverride = target;
				return ok
					? `${fg24(OK_GREEN, `✓ 已切换到 ${target.id}`)}${RESET_FG}`
					: `${fg24(BAD_RED, `× ${target.provider} 未配置凭据，模型未切换`)}${RESET_FG}`;
			});
			return;
		}

		// 思考分支是同步的，但 onSelect 已置 busy，经 withBusy 走一遍正好复位
		await this.withBusy(() => {
			this.pi.setThinkingLevel(value as Parameters<ExtensionAPI["setThinkingLevel"]>[0]);
			return `${fg24(OK_GREEN, `✓ 思考强度 → ${value}`)}${RESET_FG}`;
		});
	}

	// ---- 鼠标 ---------------------------------------------------------------

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		const viewport = panelViewport(this.terminalRows, this.rows.length);
		const scrollPanel = (): TuiMouseEventResult => {
			// wheelDelta 正值 = 向下滚（与 pi 的约定一致：负值向上）
			const delta = event.wheelDelta ?? 0;
			const before = this.top;
			this.top = clampScroll(this.top + delta, this.rows.length, viewport);
			this.requestRender();
			return { handled: true, render: this.top !== before };
		};

		// 下拉区域优先：滚动/点击都先转给 SelectList，滚轮才不会滚到外层面板。
		if (this.dropdown && this.dropdownRange) {
			const dropdownTop = this.dropdownRange.start - this.top + 1; // +1 = 顶边框
			const dropdownHeight = this.dropdownRange.end - this.dropdownRange.start;
			if (event.y >= dropdownTop && event.y < dropdownTop + dropdownHeight) {
				const result = this.dropdown.list.handleMouse({
					...event,
					// event.x 是相对面板**整行**的坐标，要扣掉两层前缀：
					// framePanel 正文行的 "│ "（ROW_PREFIX_WIDTH）+
					// 下拉行自身的前缀（DROPDOWN_PAD 空格 + │ + 空格 = DROPDOWN_PAD + 2）。
					x: Math.max(0, event.x - ROW_PREFIX_WIDTH - DROPDOWN_PAD - 2),
					y: event.y - dropdownTop - 1, // -1 = 下拉自己的顶边
					width: this.dropdownInner(this.width - FRAME_EXTRA),
					height: dropdownHeight,
				});
				if (result) {
					this.requestRender();
					// 焦点始终留在面板上（不要让 pi 把焦点给列表组件）
					return { ...result, focus: false };
				}
				return { handled: true };
			}
			// 滚轮在下拉外面：继续滚外层面板
			if (event.type === "wheel") return scrollPanel();
			// 点到下拉外面：先收起，再继续按普通点击处理
			if (event.type === "press") {
				this.dropdown = undefined;
				this.requestRender();
			} else {
				return { handled: true };
			}
		}

		if (event.type === "wheel") return scrollPanel();
		if (event.type !== "press" && event.type !== "click") {
			return undefined;
		}
		if (event.button !== "left") return undefined;

		// event.y 是 overlay 整行坐标：0 是标题，1..viewport 才是内容，
		// viewport+1 是底边框。不检查这里会把标题/底边框当成内容行。
		if (event.y < 1 || event.y > viewport) return undefined;

		const bodyRow = event.y - 1 + this.top; // -1 = 顶边框
		const hit = this.hits[bodyRow];
		if (!hit || bodyRow < 0 || bodyRow >= this.rows.length) return undefined;

		// 箭头区：‹ ›（按"被点的那一行"切换，而不是当前焦点行）
		// 命中范围按 ARROW_ZONE 的真实可见宽度算，字形一改就自动跟着变。
		// hits 里的列相对 row.text，而 event.x 含 framePanel 的 "│ " 两列。
		const arrowsCol = hit.arrowsCol === undefined ? undefined : hit.arrowsCol + ROW_PREFIX_WIDTH;
		if (hit.field && arrowsCol !== undefined && event.x >= arrowsCol) {
			const field = hit.field;
			const leftWidth = visibleWidth(ARROW_LEFT);
			const zoneWidth = visibleWidth(ARROW_ZONE);
			const offset = event.x - arrowsCol;
			if (offset < zoneWidth) {
				this.focus = field;
				const direction = offset < leftWidth ? -1 : 1;
				void this.cycle(direction, field);
				return { handled: true, focus: true };
			}
		}

		if (!hit.field) return { handled: false };

		const field = hit.field;
		const valueCol = (hit.valueCol ?? 0) + ROW_PREFIX_WIDTH;
		const onValue = event.x >= valueCol;
		const doubleClick = (event.clickCount ?? 1) >= 2;

		// 点模型 / 思考的值 → 直接展开下拉（点箭头仍然是快切）
		if (field !== "name" && onValue) {
			this.focus = field;
			this.message = undefined;
			this.openDropdown(field);
			return { handled: true, focus: true };
		}

		// 单击行 → 聚焦；双击（或单击值）会话名 → 直接改名
		if (this.focus !== field) {
			this.focus = field;
			this.message = undefined;
		}
		if (field === "name" && (doubleClick || onValue)) {
			this.startEditing(doubleClick, event.x - valueCol);
			return { handled: true, focus: true };
		}
		this.requestRender();
		return { handled: true, focus: true };
	}

	private handleEditInput(data: string): void {
		if (matchesKey(data, "escape")) {
			this.editing = false;
			this.selectAll = false;
			this.message = undefined;
			this.requestRender();
			return;
		}
		if (matchesKey(data, "return")) {
			void this.commitName();
			return;
		}
		if (matchesKey(data, "left")) {
			this.selectAll = false;
			this.cursor = Math.max(0, this.cursor - 1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "right")) {
			// 移动光标即放弃全选态（否则双击全选后按 → 再打字会整段替换）
			this.selectAll = false;
			this.cursor = Math.min(Array.from(this.draft).length, this.cursor + 1);
			this.requestRender();
			return;
		}
		if (matchesKey(data, "home") || matchesKey(data, "ctrl+a")) {
			this.selectAll = false;
			this.cursor = 0;
			this.requestRender();
			return;
		}
		if (matchesKey(data, "end") || matchesKey(data, "ctrl+e")) {
			// 同 right：移动光标要退出全选态
			this.selectAll = false;
			this.cursor = Array.from(this.draft).length;
			this.requestRender();
			return;
		}
		if (matchesKey(data, "backspace")) {
			if (this.selectAll) {
				this.selectAll = false;
				this.draft = "";
				this.cursor = 0;
				this.requestRender();
				return;
			}
			const chars = Array.from(this.draft);
			if (this.cursor > 0) {
				chars.splice(this.cursor - 1, 1);
				this.cursor -= 1;
				this.draft = chars.join("");
				this.requestRender();
			}
			return;
		}
		if (matchesKey(data, "delete")) {
			if (this.selectAll) {
				// 全选态按 delete 与 backspace 一致：整体删除
				this.selectAll = false;
				this.draft = "";
				this.cursor = 0;
				this.requestRender();
				return;
			}
			const chars = Array.from(this.draft);
			if (this.cursor < chars.length) {
				chars.splice(this.cursor, 1);
				this.draft = chars.join("");
				this.requestRender();
			}
			return;
		}
		// 普通字符 / 粘贴：去掉括起来的粘贴标记与控制字符
		const text = data
			.replace(/\x1b\[20[01]~/g, "")
			.replace(/[\x00-\x1f\x7f]/g, "");
		if (!text) return;
		if (this.selectAll) {
			// 双击全选后第一次输入 = 整体替换
			this.selectAll = false;
			this.draft = "";
			this.cursor = 0;
		}
		const chars = Array.from(this.draft);
		chars.splice(this.cursor, 0, ...Array.from(text));
		this.cursor += Array.from(text).length;
		this.draft = chars.join("");
		this.requestRender();
	}

	private startEditing(selectAll = false, clickOffset = -1): void {
		this.editing = true;
		this.selectAll = selectAll;
		this.draft = this.view.sessionName;
		const chars = Array.from(this.draft);
		// 单击定位：把点击列换算成光标下标；否则光标停在末尾
		this.cursor = clickOffset >= 0 ? cursorAtColumn(chars, clickOffset) : chars.length;
		this.message = undefined;
		this.requestRender();
	}

	private async commitName(): Promise<void> {
		// 按 code point 截断：否则第 80 个位置落在代理对中间时会存下半截，
		// 会话名从此带上非法字符。
		const name = Array.from(this.draft.replace(/\s+/g, " ").trim()).slice(0, 80).join("");
		if (!name) {
			this.message = `${WARN_YELLOW}⚠ 名称不能为空${RESET_FG}`;
			this.editing = false;
			this.requestRender();
			return;
		}
		// 先退出编辑态再走 withBusy：它内部只重绘一次（ refresh(false) ）
		this.editing = false;
		this.selectAll = false;
		await this.withBusy(() => {
			this.pi.setSessionName(name);
			return `${fg24(OK_GREEN, "✓ 已更新会话名")}${RESET_FG}`;
		});
	}

	private moveFocus(direction: number): void {
		const index = FIELDS.indexOf(this.focus);
		this.focus = FIELDS[(index + direction + FIELDS.length) % FIELDS.length]!;
		this.message = undefined;
	}

	/** ←→：在可选模型 / 思考档位之间循环，并立刻应用。 */
	private async cycle(direction: number, field: EditableField = this.focus): Promise<void> {
		if (field === "name") return;

		if (!this.isIdle()) {
			this.message = `${WARN_YELLOW}⚠ 正在生成，等这一轮结束再切换${RESET_FG}`;
			this.requestRender();
			return;
		}

		if (field === "model") {
			const models = this.view.models;
			if (models.length === 0) {
				this.message = `${WARN_YELLOW}⚠ 没有可用模型${RESET_FG}`;
				this.requestRender();
				return;
			}
			const current = this.view.modelIndex;
			const next =
				current < 0
					? direction > 0
						? 0
						: models.length - 1
					: (current + direction + models.length) % models.length;
			const target = models[next]!;
			// 先不渲染也不清提示：等 setModel 回来一次性更新（中途重绘会闪）
			await this.withBusy(async () => {
				const ok = await this.pi.setModel(
					target as unknown as Parameters<ExtensionAPI["setModel"]>[0],
				);
				if (ok) this.modelOverride = target;
				return ok
					? `${fg24(OK_GREEN, `✓ 已切换到 ${target.id}`)}${RESET_FG}`
					: `${fg24(BAD_RED, `× ${target.provider} 未配置凭据，模型未切换`)}${RESET_FG}`;
			});
			return;
		}

		const levels = supportedThinkingLevels(this.view.model);
		if (levels.length <= 1) {
			this.message = `${MUTED}该模型只有 off${RESET_FG}`;
			this.requestRender();
			return;
		}
		const current = levels.indexOf(this.view.thought);
		const next = levels[(Math.max(0, current) + direction + levels.length) % levels.length]!;
		await this.withBusy(() => {
			this.pi.setThinkingLevel(next as Parameters<ExtensionAPI["setThinkingLevel"]>[0]);
			return `${fg24(OK_GREEN, `✓ 思考强度 → ${next}`)}${RESET_FG}`;
		});
	}

	private refresh(clearMessage = true): void {
		if (this.closed) return;
		const next = collectSessionInfoView(this.ctx, this.pi.getThinkingLevel(), this.resources);
		if (this.modelOverride) {
			// ctx.model 追上本地权威值 → 覆盖作废；否则继续用本地值
			// （有的环境里 ctx.model 在同一 tick 还是旧值，会让人以为"按 → 没反应"）
			if (modelKey(next.model) === modelKey(this.modelOverride)) {
				this.modelOverride = undefined;
			} else {
				const index = next.models.findIndex(
					(entry) => modelKey(entry) === modelKey(this.modelOverride),
				);
				next.model = this.modelOverride;
				if (index >= 0) next.modelIndex = index;
			}
		}
		this.view = next;
		if (clearMessage) this.message = undefined;
		this.requestRender();
	}

	/** r：重扫「加载」区清单（技能/扩展/MCP 可能中途变了）；扫描失败保持现状。 */
	private async refreshResources(): Promise<void> {
		try {
			this.resources = await collectSessionResources(
				this.view.cwd,
				mcpServersFromApi(this.pi),
				{ force: true },
			);
		} catch {
			// 扫描失败：保留上一次的清单
		}
		if (this.closed) return;
		try {
			this.refresh();
		} catch {
			// ctx 已失效（/reload）：保持当前面板内容。
		}
	}

	/** 关闭面板：置位后飞行中的异步回调不再碰 TUI。 */
	private close(): void {
		if (this.closed) return;
		this.closed = true;
		this.done();
	}

	/** 内容（焦点 / 草稿 / 提示）变了：标记脏，下一帧按新内容重排并重绘。 */
	private requestRender(): void {
		if (this.closed) return;
		this.width = 0;
		this.tui.requestRender();
	}
}

// ---- 入口 ------------------------------------------------------------------

/** 打开信息面板（命令与快捷键共用）。 */
export async function showSessionInfoPanel(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	if (ctx.mode !== "tui") return;

	// 资源清单在打开前就 await 到手：面板宽度打开时定死（重绘纪律），
	// 若先开再异步填，长名单会被截进按空清单算出来的窄盒子里。
	// 命中启动页的扫描缓存时这一步几乎瞬时。
	const cwd = ctx.sessionManager.getCwd() || ctx.cwd;
	let resources: SessionResources;
	try {
		resources = await collectSessionResources(cwd, mcpServersFromApi(pi));
	} catch {
		resources = EMPTY_RESOURCES;
	}

	// overlay 的宽度 = 内容宽度（这样才是"盒子居中"，而不是"文字贴左"）。
	// 宽度只能从 tui 问到，所以先让工厂算出 size.width；pi 会在工厂返回后解析
	// 一次 overlayOptions（不是每帧），此时宽度已经就绪。
	const size = { width: MIN_INNER + FRAME_EXTRA };

	await ctx.ui.custom(
		(tui, theme, _keybindings, done) => {
			const panel = new SessionInfoPanel(
				theme,
				tui,
				pi,
				ctx,
				() => done(undefined),
				(tui as unknown as { terminal?: { rows?: number } }).terminal?.rows ?? 24,
				resources,
			);
			size.width = Math.min(
				MAX_INNER + FRAME_EXTRA,
				Math.max(MIN_INNER + FRAME_EXTRA, panel.preferredWidth()),
			);
			return panel;
		},
		{
			overlay: true,
			overlayOptions: () => ({
				width: size.width,
				maxHeight: "95%",
				anchor: "center",
				margin: 1,
			}),
		},
	);
}

export function setupSessionInfoPanel(pi: ExtensionAPI): void {
	// 只注册快捷键（不做命令注册：避免和别人的 /info 撞名）
	pi.registerShortcut("alt+i", {
		description: "会话信息面板",
		handler: async (ctx) => {
			await showSessionInfoPanel(pi, ctx);
		},
	});
}
