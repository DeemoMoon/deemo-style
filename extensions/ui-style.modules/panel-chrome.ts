/**
 * 浮窗共享 chrome：外框、滚动、宽度与正文前缀几何。
 * 定位策略（浮窗区域、居中、上移）仍由 overlay.ts 决定（ADR-0004）。
 */
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { BOLD_OFF, BOLD_ON } from "./theme.ts";
import { fitToWidth } from "./text.ts";

/** 边框 + 左右各一列内边距。 */
export const FRAME_EXTRA = 4;
/** 终端太窄时留出的余量（避免贴边）。 */
const TERMINAL_MARGIN = 4;
/** framePanel 的正文行前缀 “│ ” 占 2 列；鼠标坐标是整行坐标，要补上它。 */
export const ROW_PREFIX_WIDTH = 2;

/** 拿不到 ctx 主题时的兜底（测试桩 / 非 TUI 场景）。 */
const FALLBACK_THEME = { fg: (_token: string, text: string): string => text } as unknown as Theme;

/** 取当前面板主题；缺失时返回无样式兜底。 */
export function panelTheme(ctx: { ui?: { theme?: Theme } }): Theme {
	return ctx.ui?.theme ?? FALLBACK_THEME;
}

/** framePanel 只需要正文文本；会话信息面板在此基础上扩展可编辑字段。 */
export interface ContentRow {
	text: string;
}

/** 内容行 → 带边框的完整弹窗行（宽度 = inner + FRAME_EXTRA，必然居中可算）。 */
export function framePanel(
	rows: readonly ContentRow[],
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

	const fittedTitle = truncateToWidth(title, Math.max(0, total - 5), "…");
	const topFill = Math.max(0, total - 5 - visibleWidth(fittedTitle));
	const titleLine = `${border("╭─")} ${theme.fg("accent", `${BOLD_ON}${fittedTitle}${BOLD_OFF}`)}${border(
		` ${"─".repeat(topFill)}╮`,
	)}`;

	const position =
		viewport > 0 && rows.length > viewport
			? `  ${top + 1}-${Math.min(rows.length, top + viewport)}/${rows.length}`
			: "";
	// 提示过长时先截提示，否则会把底边撑宽。hint 可能自带成功/失败色；
	// position 单独用 muted，避免主题颜色一直延伸到右侧。
	const hintText = truncateToWidth(`${hint}${muted(position)}`, Math.max(0, total - 4), "…");
	const { left: leftFill, right: rightFill } = edgePads(total, visibleWidth(hintText));
	const bottomLine = `${border("╰")}${border("─".repeat(leftFill))} ${muted(hintText)} ${border(
		"─".repeat(rightFill),
	)}${border("╯")}`;

	const body = rows
		.slice(top, top + viewport)
		.map((row) => `${border("│")} ${fitToWidth(row.text, inner)} ${border("│")}`);

	return [titleLine, ...body, bottomLine];
}

/** 底边提示两侧的横线填充（两侧差不超过 1 列），供 `framePanel` 与自绘边框的弹窗共用。 */
export function edgePads(total: number, textWidth: number): { left: number; right: number } {
	const fill = Math.max(0, total - 4 - textWidth);
	const left = Math.floor(fill / 2);
	return { left, right: fill - left };
}

/** 夹住滚动位置。 */
export function clampScroll(top: number, lineCount: number, viewport: number): number {
	return Math.max(0, Math.min(top, Math.max(0, lineCount - viewport)));
}

/** 终端能给的浮层内宽（扣掉边框与边距）；低于 1 时取 1。 */
export function terminalInnerWidth(terminalCols: number): number {
	return Math.max(1, terminalCols - FRAME_EXTRA - TERMINAL_MARGIN);
}

/** 实时终端尺寸（列数可为 0 表示宿主没提供列数，供宽度夹取跳过）。 */
export interface TerminalSize {
	cols: number;
	rows: number;
}

/**
 * 读取当前终端尺寸：每次调用都现读，供 overlayOptions getter、render 与命中共用。
 * 缺失 / 非法值退回 fallback（默认 80×24）；fallback.cols 可为 0。
 */
export function readTerminalSize(
	target: unknown,
	fallback: Partial<TerminalSize> = {},
): TerminalSize {
	const defaultCols = fallback.cols ?? 80;
	const defaultRows = fallback.rows ?? 24;
	let terminal: { columns?: unknown; rows?: unknown } | undefined;
	try {
		terminal = (target as { terminal?: { columns?: unknown; rows?: unknown } } | undefined)?.terminal;
	} catch {
		terminal = undefined;
	}
	const dimension = (value: unknown, fallbackValue: number): number => {
		if (typeof value === "number" && Number.isFinite(value) && value > 0) {
			return Math.max(1, Math.trunc(value));
		}
		return Math.max(0, Math.trunc(fallbackValue));
	};
	return {
		cols: dimension(terminal?.columns, defaultCols),
		rows: dimension(terminal?.rows, defaultRows),
	};
}
