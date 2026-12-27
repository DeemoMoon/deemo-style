/**
 * 弹窗内文本选区：列区间切片与高亮的纯函数 + 两个浮层共用的鼠标选区状态机。
 *
 * 只读取弹窗自身的行数组与几何回调，不碰屏幕外背景；复制交给宿主公开的
 * `copyToClipboard`（由调用方注入默认实现），不加定时器。
 */

import { sliceByColumn, visibleWidth, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import { SGR_SEQUENCE_SOURCE, stripAnsi } from "./ansi.ts";
import { INVERSE_OFF, INVERSE_ON } from "./theme.ts";

interface SelectionPoint {
	row: number;
	col: number;
}

interface TextSelection {
	anchor: SelectionPoint;
	focus: SelectionPoint;
}

interface Bounds {
	startRow: number;
	startCol: number;
	endRow: number;
	endCol: number;
}

const SGR_REGEX = new RegExp(SGR_SEQUENCE_SOURCE, "gu");

function orderedBounds(sel: TextSelection): Bounds {
	const a = sel.anchor;
	const b = sel.focus;
	const aFirst = a.row < b.row || (a.row === b.row && a.col <= b.col);
	return aFirst
		? { startRow: a.row, startCol: a.col, endRow: b.row, endCol: b.col }
		: { startRow: b.row, startCol: b.col, endRow: a.row, endCol: a.col };
}

function rowRange(row: number, bounds: Bounds, innerWidth: number): { start: number; end: number } | undefined {
	if (row < bounds.startRow || row > bounds.endRow) return undefined;
	const iw = Math.max(0, innerWidth);
	let start: number;
	let end: number;
	if (bounds.startRow === bounds.endRow) {
		start = bounds.startCol;
		end = bounds.endCol;
	} else if (row === bounds.startRow) {
		start = bounds.startCol;
		end = iw;
	} else if (row === bounds.endRow) {
		start = 0;
		end = bounds.endCol;
	} else {
		start = 0;
		end = iw;
	}
	start = Math.max(0, Math.min(start, iw));
	end = Math.max(start, Math.min(end, iw));
	return { start, end };
}

function inverseHighlight(text: string): string {
	if (!text) return "";
	return `${INVERSE_ON}${text.replace(SGR_REGEX, (seq) => `${seq}${INVERSE_ON}`)}${INVERSE_OFF}`;
}

export function extractSelectionText(
	lines: readonly string[],
	sel: TextSelection,
	innerWidth: number,
): string {
	const bounds = orderedBounds(sel);
	const out: string[] = [];
	for (let row = bounds.startRow; row <= bounds.endRow; row += 1) {
		const line = lines[row] ?? "";
		const range = rowRange(row, bounds, innerWidth);
		const slice = range ? sliceByColumn(line, range.start, Math.max(0, range.end - range.start), true) : "";
		out.push(stripAnsi(slice).trimEnd());
	}
	return out.join("\n");
}

/** 按可见列区间高亮一行（SGR 后补反显避免色码重置反显）；供弹窗选区与输入框选区共用。 */
export function highlightColumnRange(line: string, startCol: number, endCol: number): string {
	const lineWidth = visibleWidth(line);
	const start = Math.max(0, Math.min(startCol, lineWidth));
	const end = Math.max(start, Math.min(endCol, lineWidth));
	if (end <= start) return line;
	const before = sliceByColumn(line, 0, start, true);
	const selected = sliceByColumn(line, start, end - start, true);
	const after = sliceByColumn(line, end, Math.max(0, lineWidth - end), true);
	return `${before}${inverseHighlight(selected)}${after}`;
}

export function highlightSelectionRow(
	line: string,
	row: number,
	sel: TextSelection,
	innerWidth: number,
): string {
	const range = rowRange(row, orderedBounds(sel), innerWidth);
	if (!range) return line;
	return highlightColumnRange(line, range.start, range.end);
}

function clamp(v: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, v));
}

export function mouseContentPoint(
	x: number,
	y: number,
	opts: {
		top: number;
		lineCount: number;
		viewportRows: number;
		innerWidth: number;
		leftPrefix: number;
		/** 第一行正文在组件内的 y（有边框为 1，极窄无边框为 0）。 */
		bodyStartY?: number;
	},
): SelectionPoint {
	const bodyStart = opts.bodyStartY ?? 1;
	const viewport = Math.max(1, opts.viewportRows);
	const rowInView = clamp(Math.trunc(y) - bodyStart, 0, viewport - 1);
	const row = clamp(opts.top + rowInView, 0, Math.max(0, opts.lineCount - 1));
	const col = clamp(Math.trunc(x) - opts.leftPrefix, 0, Math.max(0, opts.innerWidth));
	return { row, col };
}

export function edgeScrollDirection(y: number, viewportRows: number, bodyStartY = 1): -1 | 0 | 1 {
	const vw = Math.max(1, viewportRows);
	if (y < bodyStartY) return -1;
	if (y >= bodyStartY + vw) return 1;
	return 0;
}

interface SelectorHost {
	lines: () => readonly string[];
	innerWidth: () => number;
	leftPrefix: () => number;
	bodyStartY: () => number;
	top: () => number;
	setTop: (top: number) => void;
	viewportRows: () => number;
	copyText: (text: string) => Promise<unknown>;
	requestRender: () => void;
}

/**
 * 两个浮层视图共用的鼠标选区状态机：press capture、drag 高亮与边缘自动滚动、
 * release 自动复制并写底栏反馈（反馈在下次 reset 时清除）。
 */
export class OverlaySelector {
	private selection?: TextSelection;
	private selecting = false;
	notice?: { text: string; ok: boolean };

	private readonly host: SelectorHost;

	constructor(host: SelectorHost) {
		this.host = host;
	}

	reset(clearNotice = true): void {
		this.selection = undefined;
		this.selecting = false;
		if (clearNotice) this.notice = undefined;
	}

	highlightRow(line: string, contentRow: number, innerWidth: number): string {
		return this.selection ? highlightSelectionRow(line, contentRow, this.selection, innerWidth) : line;
	}

	private pointAt(event: TuiMouseEvent): SelectionPoint {
		return mouseContentPoint(event.x, event.y, {
			top: this.host.top(),
			lineCount: this.host.lines().length,
			viewportRows: this.host.viewportRows(),
			innerWidth: this.host.innerWidth(),
			leftPrefix: this.host.leftPrefix(),
			bodyStartY: this.host.bodyStartY(),
		});
	}

	private scrollClamped(top: number): void {
		const vw = Math.max(1, this.host.viewportRows());
		const maxTop = Math.max(0, this.host.lines().length - vw);
		this.host.setTop(clamp(top, 0, maxTop));
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.type === "press" && event.button === "left") {
			const startY = this.host.bodyStartY();
			const vw = this.host.viewportRows();
			if (vw <= 0 || event.y < startY || event.y >= startY + vw) return { handled: true, render: false };
			const point = this.pointAt(event);
			this.selection = { anchor: point, focus: point };
			this.selecting = true;
			this.notice = undefined;
			return { handled: true, capture: true, render: true };
		}
		if ((event.type === "drag" || event.type === "move") && this.selecting && this.selection) {
			const dir = edgeScrollDirection(event.y, this.host.viewportRows(), this.host.bodyStartY());
			if (dir !== 0) this.scrollClamped(this.host.top() + dir * 2);
			this.selection = { ...this.selection, focus: this.pointAt(event) };
			this.notice = undefined;
			return { handled: true, capture: true, render: true };
		}
		if (event.type === "release" && this.selecting) {
			this.selecting = false;
			if (this.selection) this.selection = { ...this.selection, focus: this.pointAt(event) };
			const text = this.selection
				? extractSelectionText(this.host.lines(), this.selection, this.host.innerWidth())
				: "";
			if (text.trim().length > 0) {
				const count = text.split("\n").length;
				void Promise.resolve(this.host.copyText(text)).then(
					() => {
						this.notice = { text: `已复制 ${count} 行`, ok: true };
						this.host.requestRender();
					},
					(error) => {
						this.notice = {
							text: `复制失败：${error instanceof Error ? error.message : String(error)}`,
							ok: false,
						};
						this.host.requestRender();
					},
				);
			}
			return { handled: true, render: true };
		}
		if (event.type === "click") return { handled: true, render: false };
		return undefined;
	}
}
