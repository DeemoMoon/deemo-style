/**
 * 三类选择弹窗（文件 / 模型 / 思考等级）共享的动态布局与排版工具。
 *
 * - `createPickerLayout` 返回的 `OverlayOptions` 用 getter 暴露宽高与列位置，
 *   宿主每次重绘读取属性都会拿到当前终端尺寸下的结果；尺寸变化时无需重开弹窗。
 * - 模型 / 思考弹窗以底边贴住入口行（`margin.bottom` 在打开时锚定，`row: "100%"`），
 *   宽度随终端列数收缩，高度按可用空间与固定开销重算。
 * - 文件弹窗居中留白，宽高随终端尺寸变化；极窄 / 极矮时始终至少保留一行。
 * - `computeModelPopupPosition` / `ModelPickerPosition` 为旧 API 的迁出实现，
 *   保持既有计算语义与原测试口径不变。
 */

import { truncateToWidth, visibleWidth, type OverlayOptions } from "@earendil-works/pi-tui";

export interface PickerSize {
	cols: number;
	rows: number;
}

export interface FilePickerLayoutSpec {
	kind: "file";
	size: () => PickerSize;
}

export interface MenuPickerLayoutSpec {
	kind: "model" | "thinking";
	size: () => PickerSize;
	anchor: { row: number; col: number };
	itemCount: number;
	preferredWidth: number;
}

export type PickerLayoutSpec = FilePickerLayoutSpec | MenuPickerLayoutSpec;

export interface PickerLayout {
	layout: OverlayOptions;
	/** 当前终端尺寸下列表可见行数（至少 1）。 */
	viewportRows: () => number;
	/** 当前终端尺寸下实际允许显示的总行数（含边框/头部/状态行，供视图紧凑降级）。 */
	availableHeight: () => number;
}

export interface ModelPickerPosition {
	width: number;
	viewportRows: number;
	totalLines: number;
	/** 0 基屏幕行（overlayOptions.row 直传值）。 */
	row: number;
	/** 0 基屏幕列（overlayOptions.col 直传值）。 */
	col: number;
}

const MIN_MODEL_PICKER_WIDTH = 28;
const MAX_MODEL_PICKER_WIDTH = 56;
const MAX_MODEL_VIEWPORT_ROWS = 12;
const MIN_FILE_PICKER_WIDTH = 30;
const MAX_FILE_PICKER_WIDTH = 92;
const MAX_FILE_VIEWPORT_ROWS = 14;
const FILE_FRAME_OVERHEAD = 6;
const FILE_HORIZONTAL_MARGIN = 1;

function finiteInt(value: number, fallback: number): number {
	return Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function dimension(value: number | undefined, fallback: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.max(1, Math.trunc(value));
}

function readSize(size: () => PickerSize): { cols: number; rows: number } {
	let raw: PickerSize | undefined;
	try {
		raw = size();
	} catch {
		raw = undefined;
	}
	return {
		cols: dimension(raw?.cols, 80),
		rows: dimension(raw?.rows, 24),
	};
}

interface ModelMetrics {
	cols: number;
	width: number;
	available: number;
	viewportRows: number;
	totalLines: number;
	row: number;
	col: number;
}

/** 模型 / 思考弹窗的统一度量：可用总高 → 视口（上限 12）→ 盒高。 */
function computeModelMetrics(
	colsRaw: number,
	availableRaw: number,
	anchorRowRaw: number,
	anchorColRaw: number,
	itemCountRaw: number,
	preferredWidthRaw: number,
	headerRowsRaw: number,
): ModelMetrics {
	const cols = dimension(colsRaw, 80);
	const preferred = finiteInt(preferredWidthRaw, MIN_MODEL_PICKER_WIDTH);
	const wantedWidth = Math.max(
		MIN_MODEL_PICKER_WIDTH,
		Math.min(MAX_MODEL_PICKER_WIDTH, preferred),
	);
	const width = Math.max(1, Math.min(cols, wantedWidth));
	const itemCount = Math.max(1, finiteInt(itemCountRaw, 1));
	const headerRows = Math.max(0, finiteInt(headerRowsRaw, 0));
	const overhead = headerRows + 3; // 上边框 + 头部行 + 底部状态/关闭行 + 下边框
	const available = Math.max(1, finiteInt(availableRaw, 1));
	const viewportRaw = Math.max(1, Math.min(MAX_MODEL_VIEWPORT_ROWS, itemCount, available - overhead));
	const totalLines = Math.max(1, Math.min(available, viewportRaw + overhead));
	const viewportRows = Math.max(1, totalLines - overhead);
	const anchorRow = finiteInt(anchorRowRaw, 0);
	const anchorCol = finiteInt(anchorColRaw, 0);
	const row = Math.max(0, anchorRow - totalLines);
	const col = Math.max(0, Math.min(anchorCol, cols - width));
	return { cols, width, available, viewportRows, totalLines, row, col };
}

/**
 * 纯函数：计算「紧贴模型名上方」的弹窗位置与尺寸，不盖住状态栏、不超屏幕右边界。
 * 旧 `model-picker.ts` 的公开 API，实现迁入本模块。
 */
export function computeModelPopupPosition(
	anchor: { row: number; col: number },
	cols: number,
	rows: number,
	itemCount: number,
	preferredWidth: number,
	/** 列表上方的头部行数（模型弹窗有 1 行搜索框传 1；思考弹窗无搜索框传 0）。 */
	headerRows = 1,
): ModelPickerPosition {
	// 保留旧语义：可用高度取锚点行数（rows 参数仅为兼容旧签名保留）。
	void rows;
	const availableAbove = Math.max(1, finiteInt(anchor?.row, 0));
	const metrics = computeModelMetrics(
		cols,
		availableAbove,
		anchor?.row,
		anchor?.col,
		itemCount,
		preferredWidth,
		headerRows,
	);
	return {
		width: metrics.width,
		viewportRows: metrics.viewportRows,
		totalLines: metrics.totalLines,
		row: metrics.row,
		col: metrics.col,
	};
}

interface FileMetrics {
	cols: number;
	width: number;
	available: number;
	viewportRows: number;
	totalLines: number;
}

/** 文件弹窗的度量：居中留白（左右/上下各 1 行），固定开销 6，视口上限 14。 */
function computeFileMetrics(colsRaw: number, rowsRaw: number): FileMetrics {
	const cols = dimension(colsRaw, 80);
	const rows = dimension(rowsRaw, 24);
	const width = Math.max(
		1,
		Math.min(
			MAX_FILE_PICKER_WIDTH,
			Math.max(MIN_FILE_PICKER_WIDTH, Math.floor(cols * 0.64)),
			Math.max(1, cols - FILE_HORIZONTAL_MARGIN * 2),
		),
	);
	const available = Math.max(1, rows - FILE_HORIZONTAL_MARGIN * 2);
	const viewportRaw = Math.max(
		1,
		Math.min(MAX_FILE_VIEWPORT_ROWS, available - FILE_FRAME_OVERHEAD),
	);
	const totalLines = Math.max(1, Math.min(available, viewportRaw + FILE_FRAME_OVERHEAD));
	const viewportRows = Math.max(1, totalLines - FILE_FRAME_OVERHEAD);
	return { cols, width, available, viewportRows, totalLines };
}

/**
 * 为三类选择弹窗创建动态 OverlayOptions。
 *
 * `size()` 每次属性读取都会调用，返回当前终端尺寸；返回的 `layout` 对象身份不变，
 * 宿主在每次重绘重新读取其 getter 属性即可跟随 resize。
 */
export function createPickerLayout(spec: PickerLayoutSpec): PickerLayout {
	if (spec.kind === "file") {
		const compute = () => {
			const size = readSize(spec.size);
			return computeFileMetrics(size.cols, size.rows);
		};
		const layout: OverlayOptions = {
			get width(): number {
				return compute().width;
			},
			get maxHeight(): number {
				return compute().totalLines;
			},
			anchor: "center",
			margin: FILE_HORIZONTAL_MARGIN,
		};
		return {
			layout,
			viewportRows: () => compute().viewportRows,
			availableHeight: () => compute().totalLines,
		};
	}

	const headerRows = spec.kind === "model" ? 1 : 0;
	const opened = readSize(spec.size);
	const anchorRow = finiteInt(spec.anchor?.row, 0);
	const anchorCol = finiteInt(spec.anchor?.col, 0);
	// 底边贴住打开时的入口行：换算成距终端底部的固定留白，终端高度变化时底边仍跟随底部。
	const marginBottom = Math.max(0, opened.rows - anchorRow);
	const compute = () => {
		const size = readSize(spec.size);
		const available = Math.max(1, size.rows - marginBottom);
		return computeModelMetrics(
			size.cols,
			available,
			anchorRow,
			anchorCol,
			spec.itemCount,
			spec.preferredWidth,
			headerRows,
		);
	};
	const layout: OverlayOptions = {
		get width(): number {
			return compute().width;
		},
		get maxHeight(): number {
			return compute().totalLines;
		},
		row: "100%",
		get col(): number {
			return compute().col;
		},
		margin: { top: 0, bottom: marginBottom, left: 0, right: 0 },
	};
	return {
		layout,
		viewportRows: () => compute().viewportRows,
		availableHeight: () => compute().totalLines,
	};
}

/** 把一行内容裁到 `innerWidth` 并补齐空格；宽度按可见列计算（ANSI/宽字符安全）。 */
export function padInner(text: string, innerWidth: number): string {
	const width = Number.isFinite(innerWidth) ? Math.max(0, Math.trunc(innerWidth)) : 0;
	if (width <= 0) return "";
	const fitted = truncateToWidth(text, width, "…");
	return fitted + " ".repeat(Math.max(0, width - visibleWidth(fitted)));
}

/** 从尾部保留不超过 `maxCols` 可见列的子串；不拆 UTF-16 代理对，宽字符不超列。 */
export function tailByWidth(text: string, maxCols: number): string {
	const width = Number.isFinite(maxCols) ? Math.max(0, Math.trunc(maxCols)) : 0;
	if (width <= 0) return "";
	const chars = Array.from(text);
	let used = 0;
	let start = chars.length;
	for (let i = chars.length - 1; i >= 0; i -= 1) {
		const w = Math.max(1, visibleWidth(chars[i]!));
		if (used + w > width) break;
		used += w;
		start = i;
	}
	return chars.slice(start).join("");
}

export interface PickerFrame {
	top: string;
	bottom: string;
	innerWidth: number;
	wrap: (inner: string) => string;
}

/**
 * 生成选择弹窗的边框行与包裹函数；`title` 传不含装饰的 `选择文件` / `选择模型` / `思考等级`。
 * 常规宽度下外观与旧版一致；极窄宽度下标题、边框和内容都被裁到不超过 `width` 列。
 */
export function pickerFrame(
	title: string,
	width: number,
	border: (s: string) => string,
): PickerFrame {
	const totalWidth = Number.isFinite(width) ? Math.max(0, Math.trunc(width)) : 0;
	if (totalWidth <= 0) {
		return { top: "", bottom: "", innerWidth: 0, wrap: () => "" };
	}
	if (totalWidth === 1) {
		return {
			top: border("╭"),
			bottom: border("╰"),
			innerWidth: 0,
			wrap: (inner: string) => truncateToWidth(inner, 1, "…"),
		};
	}

	const innerWidth = totalWidth - 2;
	const side = border("│");
	const label = `─ ${title} `;
	const fittedLabel = innerWidth > 0 ? truncateToWidth(label, innerWidth, "…") : "";
	const topFill = Math.max(0, innerWidth - visibleWidth(fittedLabel));
	const top = border(`╭${fittedLabel}${"─".repeat(topFill)}╮`);
	const bottom = border(`╰${"─".repeat(innerWidth)}╯`);
	const wrap = (inner: string): string => {
		const content = innerWidth > 0 ? truncateToWidth(inner, innerWidth, "…") : "";
		return `${side}${content}${side}`;
	};
	return { top, bottom, innerWidth, wrap };
}
