/**
 * 统一块内容窗口：运行中取尾 4 行，完成态有隐藏内容时用「提示 + 3 尾行」，
 * 展开态显示全文。
 *
 * 这里是块正文的唯一窗口口径；调用方只负责把 rows 接到自己的连接符/颜色上。
 * `width` 是正文可用宽度（不含 `⎿`、块缩进与其它外壳）。
 */

import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { normalizeNewlines } from "./text-preview.ts";

const UNIFIED_WINDOW_ROWS = 4;

type LineStyle = (line: string) => string;
const IDENTITY_STYLE: LineStyle = (line: string) => line;

interface SourceRowOptions {
	limit: number;
	skipEmptyLines: boolean;
	style: LineStyle;
}

interface ContentWindowOptions {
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

interface ContentWindowResult {
	/** 正文可视行，不含提示；折叠隐藏时按 maxRows/previewRows 的正文预算。 */
	rows: string[];
	/** 完整文本折行后的可视行数。 */
	totalRows: number;
	/** 折叠态实际隐藏的可视行数；运行中/展开态为 0。 */
	hiddenRows: number;
	/** 提示行，永远是单行且位于 rows 之前。 */
	hint?: string;
}

type TailWindowOptions = Pick<ContentWindowOptions, "maxRows" | "skipEmptyLines" | "style">;

function sourceRowOptions(
	width: number,
	options: Pick<ContentWindowOptions, "skipEmptyLines" | "style">,
): SourceRowOptions {
	return {
		limit: Math.max(1, width),
		skipEmptyLines: options.skipEmptyLines === true,
		style: options.style ?? IDENTITY_STYLE,
	};
}

/** 单条源行折成可视行；空行跳过与样式顺序是两个窗口路径共用的唯一口径。 */
function wrapSourceLine(source: string, options: SourceRowOptions): string[] {
	if (options.skipEmptyLines && source.trim() === "") return [];
	// pi-tui normally returns one empty row for an empty source line; keep it for
	// normal blocks so blank lines remain part of the content contract.
	return wrapTextWithAnsi(options.style(source), options.limit);
}

function trimTrailingEmptyRows(rows: string[]): void {
	while (rows.length > 0 && visibleWidth(rows[rows.length - 1] ?? "") === 0) rows.pop();
}

function sourceRows(text: string, width: number, options: ContentWindowOptions): string[] {
	const rowOptions = sourceRowOptions(width, options);
	const rows: string[] = [];
	for (const source of normalizeNewlines(text).split("\n")) {
		rows.push(...wrapSourceLine(source, rowOptions));
	}
	trimTrailingEmptyRows(rows);
	return rows;
}

/**
 * 只需要运行中尾窗行、不需要 totalRows/隐藏提示时的最小路径：
 * 从文本尾部按源行倒序收集，凑够可视行就停，不为前面无用的源行做样式与折行。
 */
export function contentWindowTailRows(
	text: string,
	width: number,
	options: TailWindowOptions = {},
): string[] {
	const maxRows = Math.max(1, options.maxRows ?? UNIFIED_WINDOW_ROWS);
	const rowOptions = sourceRowOptions(width, options);
	const normalized = normalizeNewlines(text);
	const reversed: string[] = [];
	let pastTrailingEmptyRows = false;
	let end = normalized.length;
	while (end >= 0) {
		const newline = end === 0 ? -1 : normalized.lastIndexOf("\n", end - 1);
		const source = normalized.slice(newline + 1, end);
		const wrapped = wrapSourceLine(source, rowOptions);
		for (let index = wrapped.length - 1; index >= 0; index--) {
			const row = wrapped[index] ?? "";
			// 与 sourceRows 的尾部清洗一致：只丢掉最末尾零宽可视行。
			if (!pastTrailingEmptyRows && visibleWidth(row) === 0) continue;
			pastTrailingEmptyRows = true;
			reversed.push(row);
			if (reversed.length === maxRows) {
				reversed.reverse();
				return reversed;
			}
		}
		if (newline === -1) break;
		end = newline;
	}
	reversed.reverse();
	return reversed;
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
	const visible = bodyRows === 0 ? [] : options.direction === "head" ? all.slice(0, bodyRows) : all.slice(-bodyRows);
	return {
		rows: visible,
		totalRows: all.length,
		hiddenRows,
		hint: truncateToWidth(hintText, Math.max(1, width), "…"),
	};
}
