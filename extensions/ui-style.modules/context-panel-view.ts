/**
 * 上下文占用面板（`/context` 命令）的纯逻辑与渲染。
 *
 * 输入：发送前快照估算/校准后的分类 token、窗口、Pi 已用估算和压缩预留。
 * 未核实、未知和部分已知分别显示，不按已用估算补齐明细。
 * 这里只做纯函数，不碰 pi 运行时，方便单测。
 */

import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { CONTEXT_CATEGORY_COLORS, type ContextCategoryKey } from "./context-contract.ts";
import { PALETTE_MUTED, fg24 } from "./theme.ts";
import { formatTokens, tokText } from "./text.ts";

export interface ContextItemInput {
	label: string;
	chars?: number;
	tokens?: number;
	unknown?: boolean;
}

export interface ContextCategoryInput {
	key: ContextCategoryKey;
	label: string;
	chars?: number;
	tokens?: number;
	items: readonly ContextItemInput[];
	unverified?: boolean;
	unknown?: boolean;
}

interface ContextPanelInput {
	categories: readonly ContextCategoryInput[];
	windowTokens: number;
	/** Pi 的当前已用估算。未知填 null，不拿部分明细代替。 */
	usedTokens: number | null;
	reportedInputTokens?: number;
	/** 压缩预留 token；拿不到设置传 null。 */
	reserveTokens: number | null;
	compactionEnabled?: boolean;
	detailNote?: string;
	calibrated?: boolean;
}

interface ContextCategoryModel {
	key: ContextCategoryKey;
	label: string;
	chars: number;
	tokens: number;
	percent: number;
	items: { label: string; tokens: number; percent: number; chars: number; unknown?: boolean }[];
	cells: number;
	unverified?: boolean;
	unknown?: boolean;
}

interface ContextPanelModel {
	windowTokens: number;
	baseTokens: number | null;
	reportedInputTokens?: number;
	percent: number;
	categories: ContextCategoryModel[];
	upstream?: ContextCategoryModel;
	reserveTokens: number | null;
	reservePercent: number;
	reserveCells: number;
	freeTokens: number;
	freePercent: number;
	freeCells: number;
	/** 16 × 9 = 144 个格子：类别下标 / -1 预留 / -2 剩余 / -3 未着色。 */
	grid: number[];
	compactionEnabled?: boolean;
	detailNote?: string;
	calibrated?: boolean;
}

// 网格 16 列 × 9 行：行数与右侧汇总（七类 + 可选 upstream + 预留 + 剩余）齐平。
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
	// 七类固定输出（即使某类为 0 也保留）；upstream 单独存放，不进入七类排序/网格。
	const categories = input.categories;
	const baseTokens = input.usedTokens;
	const toModel = (category: ContextCategoryInput): ContextCategoryModel => {
		const tokens = category.unverified ? 0 : (category.tokens ?? Math.ceil((category.chars ?? 0) / 4));
		return {
			key: category.key,
			label: category.label,
			chars: category.chars ?? 0,
			tokens,
			percent: windowTokens > 0 ? (tokens / windowTokens) * 100 : 0,
			items: [],
			cells: 0,
			unverified: category.unverified,
			unknown: category.unknown,
		};
	};
	const models = categories.filter((category) => category.key !== "upstream").map(toModel);
	const upstreamInput = categories.find((category) => category.key === "upstream");
	const upstream = upstreamInput ? toModel(upstreamInput) : undefined;
	models.sort((a, b) => b.tokens - a.tokens || a.key.localeCompare(b.key));

	const cellsOf = (tokens: number) => windowTokens > 0 ? Math.min(GRID_CELLS, Math.round(tokens * GRID_CELLS / windowTokens)) : 0;
	const usedCells = baseTokens === null ? GRID_CELLS : cellsOf(baseTokens);
	const cellCounts = models.map((model) => model.tokens > 0 ? 1 : 0);
	const minimum = cellCounts.reduce<number>((sum, n) => sum + n, 0);
	const knownTokens = models.reduce((sum, model) => sum + model.tokens, 0);
	const targetCells = Math.max(minimum, Math.min(usedCells, cellsOf(knownTokens)));
	const extras = largestRemainder(models.map((model) => model.tokens), targetCells - minimum);
	models.forEach((model, index) => {
		model.cells = (cellCounts[index] ?? 0) + (extras[index] ?? 0);
	});

	const reserveTokens = input.reserveTokens !== null && input.reserveTokens > 0 ? input.reserveTokens : null;
	const reservePercent = reserveTokens !== null && windowTokens > 0 ? (reserveTokens / windowTokens) * 100 : 0;
	const occupiedCells = Math.max(targetCells, usedCells);
	const reserveCells = Math.min(GRID_CELLS - occupiedCells, cellsOf(reserveTokens ?? 0));
	const freeCells = Math.max(0, GRID_CELLS - occupiedCells - reserveCells);

	const grid: number[] = [];
	models.forEach((model, index) => {
		for (let i = 0; i < model.cells; i += 1) grid.push(index);
	});
	while (grid.length < occupiedCells) grid.push(-3);
	for (let i = 0; i < reserveCells; i += 1) grid.push(-1);
	while (grid.length < GRID_CELLS) grid.push(-2);

	const freeTokens = baseTokens === null ? 0 : Math.max(0, windowTokens - baseTokens);
	for (const model of [...models, ...(upstream ? [upstream] : [])]) {
		const category = categories.find((entry) => entry.key === model.key)!;
		const items = model.unverified ? [] : [...category.items]
			.map((item) => ({ ...item, tokens: item.tokens ?? Math.ceil((item.chars ?? 0) / 4), chars: item.chars ?? 0 }))
			.filter((item) => item.tokens > 0 || item.unknown)
			.sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label));
		const limit = model.key === "skills" || model.key === "tools" ? TOP_ITEMS : Number.POSITIVE_INFINITY;
		const head = items.slice(0, limit);
		const rest = items.slice(limit);
		const converted = head.map((item) => {
			const tokens = item.tokens;
			return {
				label: item.label,
				chars: item.chars,
				tokens,
				percent: windowTokens > 0 ? (tokens / windowTokens) * 100 : 0,
				...(item.unknown ? { unknown: true } : {}),
			};
		});
		if (rest.length > 0) {
			const restChars = rest.reduce((acc, item) => acc + item.chars, 0);
			const tokens = rest.reduce((acc, item) => acc + item.tokens, 0);
			converted.push({
				label: `其余 ${rest.length} 个合计`,
				chars: restChars,
				tokens,
				percent: windowTokens > 0 ? (tokens / windowTokens) * 100 : 0,
			});
		}
		model.items = converted;
	}

	return {
		windowTokens,
		baseTokens,
		reportedInputTokens: input.reportedInputTokens,
		percent: windowTokens > 0 && baseTokens !== null ? (baseTokens / windowTokens) * 100 : 0,
		categories: models,
		upstream,
		reserveTokens,
		reservePercent,
		reserveCells,
		freeTokens,
		freePercent: windowTokens > 0 ? (freeTokens / windowTokens) * 100 : 0,
		freeCells,
		grid,
		compactionEnabled: input.compactionEnabled,
		detailNote: input.detailNote,
		calibrated: input.calibrated,
	};
}

const pct = (value: number): string => `${value.toFixed(1)}%`;

/** 按显示宽度右侧补空格。 */
function padRight(text: string, width: number): string {
	const widthNow = visibleWidth(text);
	return widthNow >= width ? text : text + " ".repeat(width - widthNow);
}

/** 按显示宽度左侧补空格（右对齐）。 */
function padLeft(text: string, width: number): string {
	const widthNow = visibleWidth(text);
	return widthNow >= width ? text : " ".repeat(width - widthNow) + text;
}

function gridLines(model: ContextPanelModel, theme: Theme, gap = 1): string[] {
	const cell = (index: number): string => {
		if (index === -1) return fg24(PALETTE_MUTED, "⛀");
		if (index === -2) return theme.fg("dim", "⛶");
		if (index === -3) return " ";
		const key = model.categories[index]?.key;
		if (!key || key === "upstream") return theme.fg("dim", "⛶");
		return fg24(CONTEXT_CATEGORY_COLORS[key], "⛁");
	};
	const separator = " ".repeat(gap);
	const lines: string[] = [];
	for (let row = 0; row < GRID_ROWS; row += 1) {
		const cells: string[] = [];
		for (let col = 0; col < GRID_COLS; col += 1) cells.push(cell(model.grid[row * GRID_COLS + col] ?? -2));
		lines.push(cells.join(separator));
	}
	return lines;
}

interface SummaryRow {
	prefix: string;
	label: string;
	size: string;
	percent: string;
}

function categorySummary(category: ContextCategoryModel): Pick<SummaryRow, "size" | "percent"> {
	return {
		size: category.unverified
			? "未核实"
			: category.unknown
				? (category.tokens > 0 ? `≈${formatTokens(category.tokens)}+未知` : "未知")
				: `≈${tokText(category.tokens)}`,
		percent: category.unverified || (category.unknown && category.tokens === 0)
			? "--"
			: `≈${pct(category.percent)}`,
	};
}

function summaryRows(model: ContextPanelModel, theme: Theme): SummaryRow[] {
	const rows: SummaryRow[] = model.categories.flatMap((category) => {
		if (category.key === "upstream") return [];
		return [{
			prefix: `${fg24(CONTEXT_CATEGORY_COLORS[category.key], "⛁")} `,
			label: category.label,
			...categorySummary(category),
		}];
	});
	if (model.upstream) {
		rows.push({
			prefix: "  ",
			label: model.upstream.label,
			...categorySummary(model.upstream),
		});
	}
	const reserveSwatch = fg24(PALETTE_MUTED, "⛀");
	const reserveLabel = model.compactionEnabled === false ? "压缩预留（关）" : "压缩预留";
	rows.push({
		prefix: `${reserveSwatch} `,
		label: reserveLabel,
		size: model.reserveTokens === null ? "--" : tokText(model.reserveTokens),
		percent: model.reserveTokens === null ? "--" : pct(model.reservePercent),
	});
	const free = model.baseTokens === null ? "--" : tokText(model.freeTokens);
	const freePercent = model.baseTokens === null ? "--" : pct(model.freePercent);
	rows.push({ prefix: `${theme.fg("dim", "⛶")} `, label: "剩余", size: free, percent: freePercent });
	return rows;
}

interface SummaryLayout {
	rows: SummaryRow[];
	natural: string[];
	width: number;
}

function layoutSummary(model: ContextPanelModel, theme: Theme): SummaryLayout {
	const rows = summaryRows(model, theme);
	const natural = rows.map((row) =>
		`${row.prefix}${padRight(row.label, 12)}${padLeft(row.size, 10)}${padLeft(row.percent, 7)}`,
	);
	const width = natural.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	return { rows, natural, width };
}

function fitSummary(layout: SummaryLayout, width: number): string[] {
	const { rows, natural, width: naturalWidth } = layout;
	if (width >= naturalWidth) return natural;

	const minLabel = rows.reduce((max, row) => Math.max(max, visibleWidth(row.label)), 0);
	const minSize = rows.reduce((max, row) => Math.max(max, visibleWidth(row.size)), 0);
	const minPct = rows.reduce((max, row) => Math.max(max, visibleWidth(row.percent)), 0);
	const budget = Math.max(0, width - 2);
	let labelWidth: number;
	let sizeWidth: number;
	let pctWidth: number;
	if (budget >= minLabel + minSize + minPct) {
		labelWidth = minLabel;
		sizeWidth = minSize;
		pctWidth = minPct;
		let extra = budget - minLabel - minSize - minPct;
		const grow = (current: number, target: number): number => {
			const add = Math.min(extra, Math.max(0, target - current));
			extra -= add;
			return current + add;
		};
		labelWidth = grow(labelWidth, Math.max(12, minLabel));
		sizeWidth = grow(sizeWidth, Math.max(10, minSize));
		pctWidth = grow(pctWidth, Math.max(7, minPct));
	} else {
		labelWidth = Math.max(0, budget - minSize - minPct);
		sizeWidth = minSize;
		pctWidth = minPct;
	}
	return rows.map((row) => {
		const label = labelWidth <= 0
			? ""
			: visibleWidth(row.label) > labelWidth
				? truncateToWidth(row.label, labelWidth, "…")
				: row.label;
		return `${row.prefix}${padRight(label, labelWidth)}${padLeft(row.size, sizeWidth)}${padLeft(row.percent, pctWidth)}`;
	});
}

/** 按可用内宽选明细列数：常规 3 列，窄屏降为 2 列或 1 列，避免整行截断丢后面列。 */
function detailColumnCount(width: number): number {
	const minColumn = 18;
	const gap = 3;
	return Math.max(1, Math.min(3, Math.floor((width - 2 + gap) / (minColumn + gap))));
}

function detailLines(model: ContextPanelModel, width: number, theme: Theme): string[] {
	const lines: string[] = [model.detailNote ?? "明细（≈ 为粗估）"];
	// 每个类别按位置三列排（每行三项）。**列** = 位置列；每列内部再按
	// 名字/大小/百分比三个字段对齐：字段宽度 = 该位置列内该字段的最长值。
	// 列内左对齐；列与列之间固定 3 空格；字段之间固定 2 空格。
	for (const category of [...model.categories, ...(model.upstream ? [model.upstream] : [])]) {
		if (category.unverified) continue;
		const categorySize = category.unknown
			? (category.tokens > 0 ? `≈${formatTokens(category.tokens)}+未知` : "未知")
			: `≈${formatTokens(category.tokens)}`;
		const categoryPct = category.unknown && category.tokens === 0 ? "--" : `≈${pct(category.percent)}`;
		lines.push(`${category.label} ${categorySize} · ${categoryPct}`);
		const fields = category.items.map((item) => ({
			name: item.label,
			size: item.unknown
				? (item.tokens > 0 ? `≈${formatTokens(item.tokens)}+未知` : "未知")
				: `≈${formatTokens(item.tokens)}`,
			pct: item.unknown && item.tokens === 0 ? "--" : `≈${pct(item.percent)}`,
		}));
		const columns = detailColumnCount(width);
		const rows: Array<Array<{ name: string; size: string; pct: string }>> = [];
		for (let i = 0; i < fields.length; i += columns) rows.push(fields.slice(i, i + columns));
		const widths = Array.from({ length: columns }, (_, column) => {
			const columnFields = rows.flatMap((row) => (row[column] ? [row[column]!] : []));
			return {
				name: Math.max(0, ...columnFields.map((field) => visibleWidth(field.name))),
				size: Math.max(0, ...columnFields.map((field) => visibleWidth(field.size))),
				pct: Math.max(0, ...columnFields.map((field) => visibleWidth(field.pct))),
			};
		});
		const naturalNames = widths.map((fieldWidth) => fieldWidth.name);
		const fixedTotal = widths.reduce((sum, fieldWidth) => sum + fieldWidth.size + fieldWidth.pct + 4, 0)
			+ 2 + 3 * (columns - 1);
		const availableNames = width - fixedTotal;
		const naturalTotal = naturalNames.reduce((sum, n) => sum + n, 0);
		const minimumNames = naturalNames.map((n) => n > 0 ? 1 : 0);
		const minimumTotal = minimumNames.reduce<number>((sum, n) => sum + n, 0);
		let nameBudgets: number[];
		if (naturalTotal <= availableNames) {
			nameBudgets = naturalNames;
		} else if (availableNames <= minimumTotal) {
			nameBudgets = minimumNames;
		} else {
			const extraAvailable = availableNames - minimumTotal;
			const wants = naturalNames.map((n, i) => Math.max(0, n - minimumNames[i]!));
			const totalWants = wants.reduce((sum, n) => sum + n, 0) || 1;
			nameBudgets = naturalNames.map((n, i) => minimumNames[i]! + Math.floor((extraAvailable * wants[i]!) / totalWants));
			let leftover = availableNames - nameBudgets.reduce((sum, n) => sum + n, 0);
			for (let i = 0; leftover > 0 && i < nameBudgets.length; i += 1) {
				if (nameBudgets[i]! < naturalNames[i]!) {
					nameBudgets[i]! += 1;
					leftover -= 1;
				}
			}
		}
		const displayRows = rows.map((row) => row.map((field, column) => {
			const budget = nameBudgets[column]!;
			return {
				...field,
				name: visibleWidth(field.name) > budget ? truncateToWidth(field.name, budget, "…") : field.name,
			};
		}));
		for (const [column, fieldWidth] of widths.entries()) {
			fieldWidth.name = Math.max(0, ...displayRows.flatMap((row) => (row[column] ? [visibleWidth(row[column]!.name)] : [])));
		}
		const itemText = (column: number, field: { name: string; size: string; pct: string }): string => {
			const fieldWidth = widths[column]!;
			return `${padRight(field.name, fieldWidth.name)}  ${padRight(field.size, fieldWidth.size)}  ${padRight(field.pct, fieldWidth.pct)}`;
		};
		const columnTexts = widths.map((fieldWidth) => fieldWidth.name + fieldWidth.size + fieldWidth.pct + 4);
		for (const row of displayRows) {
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
	const gridWide = gridLines(model, theme);
	const summary = layoutSummary(model, theme);
	const gridWidth = gridWide.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	const summaryWidth = summary.width;
	const used = model.baseTokens === null ? "未知" : `≈${formatTokens(model.baseTokens)} (${pct(model.percent)})`;
	const window = formatTokens(model.windowTokens);
	const fullHeader = `上下文窗口 ${window} · Pi 估算已用 ${used}`;
	const header = visibleWidth(fullHeader) <= width ? fullHeader : `窗口 ${window} · Pi 估算已用 ${used}`;
	const input = model.reportedInputTokens;
	const reported = `最近实报输入 ${input === undefined ? "未知" : `${input.toLocaleString("en-US")} tok`}`;
	const combined = `${header} · ${reported}`;
	// 保持居中和网格前的空行；极窄时也不截断实报的有效整数。
	const headings = visibleWidth(combined) <= width ? [combined] : [header, reported].flatMap((line) => wrapTextWithAnsi(line, width));
	const upper = [...headings.map((line) => centerLine(line, width)), ""];
	// 常规宽度：左右平分，网格在左半区居中、汇总在右半区居中。
	// 半区放不下完整网格/汇总（内宽 60/61 时 31 列网格会被截掉末格）就上下堆叠，
	// 窄到 31 列以下时缩掉网格列间距；两边都不超宽、不靠超出可用宽度的硬最小值。
	const leftHalf = Math.floor(width / 2);
	const rightHalf = width - leftHalf;
	if (leftHalf >= gridWidth && rightHalf >= summaryWidth) {
		const rowCount = Math.max(gridWide.length, summary.natural.length);
		for (let i = 0; i < rowCount; i += 1) {
			upper.push(centerIn(`${gridWide[i] ?? ""}`, leftHalf) + centerIn(`${summary.natural[i] ?? ""}`, rightHalf));
		}
	} else {
		const grid = width >= gridWidth ? gridWide : gridLines(model, theme, 0);
		const stack = [...grid, ...fitSummary(summary, width)];
		const stackWidth = stack.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
		const stackPad = Math.max(0, Math.floor((width - stackWidth) / 2));
		for (const line of stack) upper.push(`${` `.repeat(stackPad)}${line}`.trimEnd());
	}
	// 明细整块先水平居中，块内部仍左对齐（标题顶格、子项缩进）。
	const details = detailLines(model, width, theme);
	const blockWidth = details.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	const blockPad = Math.max(0, Math.floor((width - blockWidth) / 2));
	const fit = (line: string): string => (visibleWidth(line) > width ? truncateToWidth(line, width, "…") : line);
	// 面板首行前 1 行；上半紧凑；明细前 1 行；明细区每行空一行（末行后也空一行）。
	return [
		"",
		...upper.map(fit),
		"",
		...details.map((line) => `${" ".repeat(blockPad)}${line}`).flatMap((line) => [fit(line), ""]),
	];
}
