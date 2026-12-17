/** 单子代理块的行拼装：黄色任务、统一正文窗口、底行。 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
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
import { TASK_TEXT_RGB, TASK_WRAP_CLOSE, TASK_WRAP_OPEN } from "./subagent-data.ts";

/** 任务行：黄色、整段用「」包起来、续行对齐到「后面的第一个字。 */
export function taskLines(task: string | undefined, width: number, nest = ""): string[] {
	if (!task || !task.trim()) return [];
	const openWidth = Math.max(1, visibleWidth(TASK_WRAP_OPEN));
	const contentWidth = Math.max(1, contentWidthOf(width, { nest, hang: openWidth }));
	const compact = normalizeNewlines(task).replace(/\n[ \t]*\n+/g, "\n");
	const wrapped = `${TASK_WRAP_OPEN}${compact}${TASK_WRAP_CLOSE}`;
	const hang = " ".repeat(openWidth);
	return connectorLines(wrapped, {
		width,
		indent: UI_INDENT,
		nest,
		hang,
		contentWidth,
		styleSegment: (segment) => `${sgr(TASK_TEXT_RGB)}${segment}${RESET_FG}`,
	});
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
	fallback?: string;
	/** 是否让首行使用 `⎿`；任务已在上一组件时传 false。 */
	useFirst?: boolean;
	nest?: string;
}): string[] {
	const nest = options.nest ?? "";
	const body = options.body?.trim() ?? "";
	const fallback = options.fallback ?? (options.running ? "(执行中…)" : "(无输出)");
	const bodyText = body || fallback;
	const contentWidth = Math.max(1, contentWidthOf(options.width, { nest, extra: options.running ? 1 : 0 }));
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
		return `${UI_INDENT}${nest}${prefix}${line}`;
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
