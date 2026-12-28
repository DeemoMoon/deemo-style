/** 单子代理块的行拼装：暗黄任务（默认 2 行预览）、统一正文窗口、底行。 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
	PALETTE_MUTED,
	PREVIEW_CONNECTOR_FIRST,
	PREVIEW_CONNECTOR_REST,
	RESET_FG,
	sgr,
	UI_INDENT,
	contentWidthOf,
} from "./theme.ts";
import type { ThemeLike } from "./theme.ts";
import { connectorLines } from "./connector-text.ts";
import { contentWindowRows } from "./content-window.ts";
import { normalizeNewlines } from "./text-preview.ts";
import { hiddenLinesHint } from "./pi-shapes.ts";
import { TASK_PREVIEW_ROWS, TASK_TEXT_RGB, TASK_WRAP_CLOSE, TASK_WRAP_OPEN } from "./subagent-data.ts";

/**
 * 任务行：暗黄、整段用「」包起来、续行对齐到「后面的第一个字。
 * 默认只显示前 TASK_PREVIEW_ROWS 行，超出附 muted 隐藏提示；expanded 时显示完整任务。
 */
export function taskLines(
	task: string | undefined,
	width: number,
	options: { expanded?: boolean; nest?: string; keyHint?: (key: string, fallback: string) => string } = {},
): string[] {
	if (!task || !task.trim()) return [];
	const nest = options.nest ?? "";
	const openWidth = Math.max(1, visibleWidth(TASK_WRAP_OPEN));
	const contentWidth = Math.max(1, contentWidthOf(width, { nest, hang: openWidth }));
	const compact = normalizeNewlines(task).replace(/\n[ \t]*\n+/g, "\n");
	const wrapped = `${TASK_WRAP_OPEN}${compact}${TASK_WRAP_CLOSE}`;
	const hang = " ".repeat(openWidth);
	const lines = connectorLines(wrapped, {
		width,
		indent: UI_INDENT,
		nest,
		hang,
		contentWidth,
		styleSegment: (segment) => `${sgr(TASK_TEXT_RGB)}${segment}${RESET_FG}`,
	});
	const limit = TASK_PREVIEW_ROWS;
	if (options.expanded || lines.length <= limit) return lines;
	const hint = hiddenLinesHint(lines.length - limit, options.keyHint);
	const hintLine = truncateToWidth(
		`${UI_INDENT}${nest}${PREVIEW_CONNECTOR_REST}${sgr(PALETTE_MUTED)}${hint}${RESET_FG}`,
		Math.max(1, width),
		"…",
	);
	return [...lines.slice(0, limit), hintLine];
}

/** 子代理正文的统一内容窗口；任务由调用区标题视图负责，这里只画正文/结论/错误。 */
export function subagentWindowLines(options: {
	body?: string;
	width: number;
	theme: ThemeLike;
	running: boolean;
	expanded: boolean;
	maxRows?: number;
	previewRows?: number;
	direction?: "tail" | "head";
	bodyStyle?: (line: string) => string;
	/** 是否让首行使用 `⎿`；有 task 时任务首行已占用，传 false；没有 task 时传 true。 */
	useFirst?: boolean;
}): string[] {
	const body = options.body?.trim() ?? "";
	const bodyText = body || (options.running ? "(执行中…)" : "(无输出)");
	const contentWidth = Math.max(1, contentWidthOf(options.width, { extra: options.running ? 1 : 0 }));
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
	const bodyRows = window.hint === undefined
		? window.rows
		: [options.theme.fg("muted", window.hint), ...window.rows];
	const useFirst = options.useFirst ?? false;
	const out = bodyRows.map((line, index) => {
		const prefix = index === 0 && useFirst ? PREVIEW_CONNECTOR_FIRST : PREVIEW_CONNECTOR_REST;
		return `${UI_INDENT}${prefix}${line}`;
	});
	if (options.running && out.length > 0) {
		const last = out.length - 1;
		out[last] = `${truncateToWidth(out[last] ?? "", Math.max(0, options.width - 1), "")}${options.theme.fg("dim", "▍")}`;
	}
	return out;
}

/** 底行：已着色的 footer 文本，沿用连接符续行缩进。 */
export function footerLine(footerText: string, nest = ""): string {
	return `${UI_INDENT}${nest}${PREVIEW_CONNECTOR_REST}${footerText}`;
}
