/**
 * 上下文占用面板（`/context` 命令）的纯逻辑与渲染。
 *
 * 输入：7 类（及其明细项）的字符量、窗口 token、上报已用 token（可能未知）、
 * 压缩预留 token。输出：一个可直接渲染的模型——网格格子、7 类汇总、明细行。
 * 这里只做纯函数，不碰 pi 运行时，方便单测。
 */

import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { CONTEXT_PART_COLORS } from "./context-breakdown.ts";
import { DIM_GRAY_RGB, fg24 } from "./theme.ts";
import { formatTokens, tokText } from "./text.ts";

export type ContextCategoryKey = "system" | "project" | "tools" | "mcp" | "skills" | "messages" | "other";

export interface ContextItemInput {
	label: string;
	chars: number;
}

export interface ContextCategoryInput {
	key: ContextCategoryKey;
	label: string;
	/** 该类的字符总量（可大于明细项之和：多出来的算“包装/规则”）。 */
	chars: number;
	items: readonly ContextItemInput[];
}

export interface ContextPanelInput {
	categories: readonly ContextCategoryInput[];
	windowTokens: number;
	/** 上报的已用 token；未知（刚压缩完等）传 null，按字符估算。 */
	usedTokens: number | null;
	/** 压缩预留 token；拿不到设置传 null。 */
	reserveTokens: number | null;
	compactionEnabled?: boolean;
}

export interface ContextCategoryModel {
	key: ContextCategoryKey;
	label: string;
	chars: number;
	tokens: number;
	percent: number;
	items: { label: string; tokens: number; percent: number; chars: number }[];
	cells: number;
}

export interface ContextPanelModel {
	windowTokens: number;
	baseTokens: number;
	estimated: boolean;
	percent: number;
	categories: ContextCategoryModel[];
	reserveTokens: number | null;
	reservePercent: number;
	reserveCells: number;
	freeTokens: number;
	freePercent: number;
	freeCells: number;
	/** 100 个格子：类别下标 / -1 预留 / -2 空。 */
	grid: number[];
	compactionEnabled?: boolean;
}

const CATEGORY_COLORS: Record<ContextCategoryKey, readonly [number, number, number]> = {
	system: CONTEXT_PART_COLORS.system,
	project: CONTEXT_PART_COLORS.project,
	tools: CONTEXT_PART_COLORS.tools,
	mcp: CONTEXT_PART_COLORS.extensions,
	skills: CONTEXT_PART_COLORS.skills,
	messages: CONTEXT_PART_COLORS.user,
	other: CONTEXT_PART_COLORS.other,
};

// 网格 16 列 × 9 行：行数与右侧汇总（7 类 + 预留 + 剩余）齐平。
const GRID_COLS = 16;
const GRID_ROWS = 9;
const GRID_CELLS = GRID_COLS * GRID_ROWS;
const TOP_ITEMS = 8;

/** 最大余数法：把 `total` 个格子按权重分给各项，返回每项格数（和恰为 total）。 */
export function largestRemainder(weights: readonly number[], total: number): number[] {
	const sum = weights.reduce((acc, w) => acc + Math.max(0, w), 0);
	if (sum <= 0 || total <= 0) return weights.map(() => 0);
	const quotas = weights.map((w) => (Math.max(0, w) / sum) * total);
	const floors = quotas.map((q) => Math.floor(q));
	let remain = total - floors.reduce((acc, v) => acc + v, 0);
	const order = quotas
		.map((q, i) => ({ i, frac: q - floors[i]! }))
		.sort((a, b) => b.frac - a.frac || a.i - b.i);
	const result = [...floors];
	for (let k = 0; k < order.length && remain > 0; k += 1) {
		result[order[k]!.i] += 1;
		remain -= 1;
	}
	return result;
}

export function buildContextPanelModel(input: ContextPanelInput): ContextPanelModel {
	const windowTokens = Math.max(0, input.windowTokens);
	// 7 类固定输出（即使某类为 0，汇总也保持 7 行）。
	const categories = input.categories;
	const totalChars = categories.reduce((acc, category) => acc + category.chars, 0);
	const estimated = input.usedTokens === null;
	const baseTokens = estimated ? Math.ceil(totalChars / 4) : (input.usedTokens as number);

	const models: ContextCategoryModel[] = categories.map((category) => {
		const tokens = totalChars > 0 ? Math.round((baseTokens * category.chars) / totalChars) : 0;
		return {
			key: category.key,
			label: category.label,
			chars: category.chars,
			tokens,
			percent: windowTokens > 0 ? (tokens / windowTokens) * 100 : 0,
			items: [],
			cells: 0,
		};
	});
	models.sort((a, b) => b.tokens - a.tokens || a.key.localeCompare(b.key));

	const usedPercent = windowTokens > 0 ? (baseTokens / windowTokens) * 100 : 0;
	const usedCells = Math.max(0, Math.min(GRID_CELLS, Math.round((usedPercent / 100) * GRID_CELLS)));
	// 每个非零类**至少占 1 格**（用户要求：占比再小也要显示）；不够分时允许略超真实占比。
	const nonZero = models.filter((model) => model.chars > 0);
	const targetCells = Math.max(usedCells, Math.min(GRID_CELLS, nonZero.length));
	const cellCounts = models.map((model) => (model.chars > 0 ? 1 : 0));
	const remaining = Math.max(0, targetCells - cellCounts.reduce((acc, value) => acc + value, 0));
	const extras = largestRemainder(
		models.map((model) => (model.chars > 0 ? model.chars : 0)),
		remaining,
	);
	models.forEach((model, index) => {
		model.cells = (cellCounts[index] ?? 0) + (extras[index] ?? 0);
	});

	const reserveTokens = input.reserveTokens !== null && input.reserveTokens > 0 ? input.reserveTokens : null;
	const reservePercent = reserveTokens !== null && windowTokens > 0 ? (reserveTokens / windowTokens) * 100 : 0;
	const reserveCells = Math.min(
		Math.max(0, GRID_CELLS - usedCells),
		Math.round((reservePercent / 100) * GRID_CELLS),
	);
	const freeCells = Math.max(0, GRID_CELLS - usedCells - reserveCells);

	const grid: number[] = [];
	models.forEach((model, index) => {
		for (let i = 0; i < model.cells; i += 1) grid.push(index);
	});
	for (let i = 0; i < reserveCells; i += 1) grid.push(-1);
	while (grid.length < GRID_CELLS) grid.push(-2);

	const freeTokens = Math.max(0, windowTokens - baseTokens - (reserveTokens ?? 0));
	models.forEach((model) => {
		const category = categories.find((entry) => entry.key === model.key)!;
		const items = [...category.items]
			.filter((item) => item.chars > 0)
			.sort((a, b) => b.chars - a.chars);
		const limit = model.key === "skills" || model.key === "tools" ? TOP_ITEMS : Number.POSITIVE_INFINITY;
		const head = items.slice(0, limit);
		const rest = items.slice(limit);
		const converted = head.map((item) => {
			const tokens = model.chars > 0 ? Math.round((model.tokens * item.chars) / model.chars) : 0;
			return {
				label: item.label,
				chars: item.chars,
				tokens,
				percent: windowTokens > 0 ? (tokens / windowTokens) * 100 : 0,
			};
		});
		if (rest.length > 0) {
			const restChars = rest.reduce((acc, item) => acc + item.chars, 0);
			const tokens = model.chars > 0 ? Math.round((model.tokens * restChars) / model.chars) : 0;
			converted.push({
				label: `其余 ${rest.length} 个合计`,
				chars: restChars,
				tokens,
				percent: windowTokens > 0 ? (tokens / windowTokens) * 100 : 0,
			});
		}
		model.items = converted;
	});

	return {
		windowTokens,
		baseTokens,
		estimated,
		percent: windowTokens > 0 ? (baseTokens / windowTokens) * 100 : 0,
		categories: models,
		reserveTokens,
		reservePercent,
		reserveCells,
		freeTokens,
		freePercent: windowTokens > 0 ? (freeTokens / windowTokens) * 100 : 0,
		freeCells,
		grid,
		compactionEnabled: input.compactionEnabled,
	};
}

const pct = (value: number): string => `${value.toFixed(1)}%`;

/** 按显示宽度右侧补空格。 */
function padRight(text: string, width: number): string {
	const widthNow = visibleWidth(text);
	return widthNow >= width ? text : text + " ".repeat(width - widthNow);
}

function gridLines(model: ContextPanelModel, theme: Theme): string[] {
	const cell = (index: number): string => {
		if (index === -1) return fg24(DIM_GRAY_RGB, "⛀");
		if (index === -2) return theme.fg("dim", "⛶");
		const key = model.categories[index]?.key;
		if (!key) return theme.fg("dim", "⛶");
		return fg24(CATEGORY_COLORS[key], "⛁");
	};
	const lines: string[] = [];
	for (let row = 0; row < GRID_ROWS; row += 1) {
		const cells: string[] = [];
		for (let col = 0; col < GRID_COLS; col += 1) cells.push(cell(model.grid[row * GRID_COLS + col] ?? -2));
		lines.push(cells.join(" "));
	}
	return lines;
}

function summaryLines(model: ContextPanelModel, theme: Theme): string[] {
	const lines = model.categories.map((category) => {
		const swatch = fg24(CATEGORY_COLORS[category.key], "⛁");
		return `${swatch} ${padRight(category.label, 12)}${tokText(category.tokens).padStart(10)}${pct(category.percent).padStart(7)}`;
	});
	const reserveSwatch = fg24(DIM_GRAY_RGB, "⛀");
	const reserveText = model.reserveTokens === null ? "--" : formatTokens(model.reserveTokens);
	const reservePctText = model.reserveTokens === null ? "--" : pct(model.reservePercent);
	const reserveLabel = model.compactionEnabled === false ? "压缩预留（关）" : "压缩预留";
	lines.push(
		`${reserveSwatch} ${padRight(reserveLabel, 12)}${(reserveText === "--" ? "--" : tokText(model.reserveTokens ?? 0)).padStart(10)}${reservePctText.padStart(7)}`,
	);
	lines.push(`${theme.fg("dim", "⛶")} ${padRight("剩余", 12)}${tokText(model.freeTokens).padStart(10)}${pct(model.freePercent).padStart(7)}`);
	return lines;
}

/** 三列明细的单列宽（与顶部网格块同宽，保证上下列对齐）。 */
function columnWidthOf(width: number): number {
	return Math.max(12, Math.floor((width - 6) / 3));
}

function detailLines(model: ContextPanelModel, width: number, theme: Theme): string[] {
	const lines: string[] = ["明细（类合计降序，类内按大小降序）"];
	const columnWidth = columnWidthOf(width);
	// 每个类别按位置三列排（每行三项）。**列** = 位置列；每列内部再按
	// 名字/大小/百分比三个字段对齐：字段宽度 = 该位置列内该字段的最长值。
	// 列内左对齐；列与列之间固定 3 空格；字段之间固定 2 空格。
	const split = (field: { name: string; size: string; pct: string }) => field;
	for (const category of model.categories) {
		lines.push(`${category.label} ${formatTokens(category.tokens)} · ${pct(category.percent)}`);
		const fields = category.items.map((item) => ({
			name: item.label,
			size: formatTokens(item.tokens),
			pct: pct(item.percent),
		}));
		const rows: Array<Array<{ name: string; size: string; pct: string }>> = [];
		for (let i = 0; i < fields.length; i += 3) rows.push(fields.slice(i, i + 3));
		const widths = [0, 1, 2].map((column) => {
			const columnFields = rows.flatMap((row) => (row[column] ? [split(row[column]!)] : []));
			return {
				name: Math.max(0, ...columnFields.map((field) => visibleWidth(field.name))),
				size: Math.max(0, ...columnFields.map((field) => visibleWidth(field.size))),
				pct: Math.max(0, ...columnFields.map((field) => visibleWidth(field.pct))),
			};
		});
		const itemText = (column: number, field: { name: string; size: string; pct: string }): string => {
			const width = widths[column]!;
			const name = visibleWidth(field.name) > columnWidth
				? truncateToWidth(field.name, columnWidth, "…")
				: field.name;
			return `${padRight(name, Math.max(width.name, visibleWidth(name)))}  ${padRight(field.size, width.size)}  ${padRight(field.pct, width.pct)}`;
		};
		const columnTexts = widths.map((width) => width.name + width.size + width.pct + 4);
		for (const row of rows) {
			const texts = row.map((field, column) => padRight(itemText(column, field), columnTexts[column]!));
			lines.push(`  ${texts.join("   ")}`.trimEnd());
		}
	}
	return lines;
}

/** 渲染整个面板（不含浮层边框）。 */
/** 把一行按整体宽度居中（左侧补空格）。 */
function centerLine(line: string, width: number): string {
	const pad = Math.max(0, Math.floor((width - visibleWidth(line)) / 2));
	return `${" ".repeat(pad)}${line}`.trimEnd();
}

/** 在一个固定宽度的区间内居中：左补 + 文本 + 右补（右补保住区块右边界）。 */
function centerIn(text: string, width: number): string {
	const body = visibleWidth(text) > width ? truncateToWidth(text, width, "…") : text;
	const leftPad = Math.max(0, Math.floor((width - visibleWidth(body)) / 2));
	const rightPad = Math.max(0, width - leftPad - visibleWidth(body));
	return `${" ".repeat(leftPad)}${body}${" ".repeat(rightPad)}`;
}

export function renderContextPanelLines(model: ContextPanelModel, width: number, theme: Theme): string[] {
	const grid = gridLines(model, theme);
	const summary = summaryLines(model, theme);
	const header = `${model.estimated ? "估算 · " : ""}上下文窗口 ${formatTokens(model.windowTokens)} · 已用 ${formatTokens(model.baseTokens)} (${pct(model.percent)})`;
	// 上半部分（顶部汇总行 + 网格/汇总）行间不空行：顶部汇总行与网格之间留 1 行。
	const upper: string[] = [centerLine(header, width), ""];
	// 顶部：先把面板左右平分，网格在左半区居中、汇总在右半区居中。
	const leftHalf = Math.floor(width / 2);
	const rightHalf = width - leftHalf;
	const rowCount = Math.max(grid.length, summary.length);
	for (let i = 0; i < rowCount; i += 1) {
		upper.push(centerIn(`${grid[i] ?? ""}`, leftHalf) + centerIn(`${summary[i] ?? ""}`, rightHalf));
	}
	// 明细整块先水平居中，块内部仍左对齐（标题顶格、子项缩进）。
	const details = detailLines(model, width, theme);
	const blockWidth = details.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	const blockPad = Math.max(0, Math.floor((width - blockWidth) / 2));
	const fitted = [...upper, "", ...details.map((line) => `${" ".repeat(blockPad)}${line}`)].map((line) =>
		visibleWidth(line) > width ? truncateToWidth(line, width, "…") : line,
	);
	// 面板首行前留 1 行；明细区仍按数据面板的"每行空一行"（末行后也空一行）。
	const spaced: string[] = [""];
	for (const line of fitted.slice(0, upper.length + 1)) spaced.push(line);
	for (const line of fitted.slice(upper.length + 1)) spaced.push(line, "");
	return spaced;
}
