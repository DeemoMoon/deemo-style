/**
 * 统一块内容窗口：运行中取尾 4 行，完成态有隐藏内容时用「提示 + 3 尾行」，
 * 展开态显示全文。
 *
 * 这里是块正文的唯一窗口口径；调用方只负责把 rows 接到自己的连接符/颜色上。
 * `width` 是正文可用宽度（不含 `⎿`、块缩进与其它外壳）。
 */

import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
	PREVIEW_CONNECTOR_FIRST,
	PREVIEW_CONNECTOR_REST,
	UI_INDENT,
	contentWidthOf,
} from "./theme.ts";

export const UNIFIED_WINDOW_ROWS = 4;

export interface ContentWindowOptions {
	/** 运行中取尾窗；完成态才显示隐藏提示。 */
	running?: boolean;
	/** 展开态显示全部可视行。 */
	expanded?: boolean;
	/** 总窗口高度；统一块默认 4。 */
	maxRows?: number;
	/** 折叠态正文最多显示的 visual rows；有隐藏内容时另加一行提示。 */
	previewRows?: number;
	/** web 结果等语义块可以选择不让空行占窗口。 */
	skipEmptyLines?: boolean;
	/** 默认取尾部；技能回退预览可取正文前部。 */
	direction?: "tail" | "head";
	/** 隐藏内容提示，返回的文本会被压成一行且不会超宽。 */
	hint?: (hiddenRows: number) => string;
	/** 正文行样式。 */
	style?: (line: string) => string;
}

export interface ContentWindowResult {
	/** 正文可视行，不含提示；折叠隐藏时按 maxRows/previewRows 的正文预算。 */
	rows: string[];
	/** 完整文本折行后的可视行数。 */
	totalRows: number;
	/** 折叠态实际隐藏的可视行数；运行中/展开态为 0。 */
	hiddenRows: number;
	/** 提示行，永远是单行且位于 rows 之前。 */
	hint?: string;
}

function sourceRows(text: string, width: number, options: ContentWindowOptions): string[] {
	const limit = Math.max(1, width);
	const style = options.style ?? ((line: string) => line);
	const rows: string[] = [];
	const normalized = text.replace(/\r\n?/gu, "\n");
	for (const source of normalized.split("\n")) {
		if (options.skipEmptyLines === true && source.trim() === "") continue;
		const wrapped = wrapTextWithAnsi(style(source), limit);
		// pi-tui normally returns one empty row for an empty source line; keep it for
		// normal blocks so blank lines remain part of the content contract.
		rows.push(...wrapped);
	}
	while (rows.length > 0 && visibleWidth(rows[rows.length - 1] ?? "") === 0) rows.pop();
	return rows;
}

/** 统一窗口的纯行视图。 */
export function contentWindowRows(
	text: string,
	width: number,
	options: ContentWindowOptions = {},
): ContentWindowResult {
	const maxRows = Math.max(1, options.maxRows ?? UNIFIED_WINDOW_ROWS);
	const all = sourceRows(text, width, options);
	if (options.expanded === true) {
		return { rows: all, totalRows: all.length, hiddenRows: 0 };
	}
	if (options.running === true) {
		return {
			rows: all.slice(-maxRows),
			totalRows: all.length,
			hiddenRows: 0,
		};
	}
	const previewRows = options.previewRows === undefined
		? undefined
		: Math.max(0, options.previewRows);
	const bodyRows = previewRows ?? Math.max(0, maxRows - 1);
	if (all.length <= (previewRows === undefined ? maxRows : bodyRows)) {
		return { rows: all, totalRows: all.length, hiddenRows: 0 };
	}

	// 有隐藏内容时，提示行占总高度中的一行；previewRows 是显式的正文预算，
	// 供技能等“无隐藏时也不能超过 N 行”的专用窗口使用。
	const hiddenRows = Math.max(0, all.length - bodyRows);
	const hintText = options.hint?.(hiddenRows) ?? `… 还有 ${hiddenRows} 行（展开）`;
	const visible = options.direction === "head" ? all.slice(0, bodyRows) : all.slice(-bodyRows);
	return {
		rows: visible,
		totalRows: all.length,
		hiddenRows,
		hint: truncateToWidth(hintText, Math.max(1, width), "…"),
	};
}

export interface ContentWindowLinesOptions extends ContentWindowOptions {
	/** 正文可用宽度。 */
	width: number;
	/** 外层总宽度；默认用 width 直接作为正文宽度。 */
	outerWidth?: number;
	indent?: string;
	firstPrefix?: string;
	restPrefix?: string;
}

/** 统一窗口 + `⎿` 连接符的通用视图函数。 */
export function contentWindowLines(
	text: string,
	options: ContentWindowLinesOptions,
): string[] {
	const indent = options.indent ?? UI_INDENT;
	const firstPrefix = options.firstPrefix ?? PREVIEW_CONNECTOR_FIRST;
	const restPrefix = options.restPrefix ?? PREVIEW_CONNECTOR_REST;
	const width = options.outerWidth === undefined
		? options.width
		: contentWidthOf(options.outerWidth, { nest: indent });
	const result = contentWindowRows(text, width, options);
	const rows = result.hint === undefined ? result.rows : [result.hint, ...result.rows];
	return rows.map((row, index) => `${indent}${index === 0 ? firstPrefix : restPrefix}${row}`);
}
