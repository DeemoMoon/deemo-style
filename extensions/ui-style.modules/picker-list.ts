/**
 * 三类选择弹窗（文件 / 模型 / 思考等级）共享的列表交互、搜索输入与紧凑排版原语。
 *
 * 这里只放平级的深模块原语，不做「万能基类」：各视图仍保有自己的数据来源、
 * 过滤规则与项目行样式，只通过组合复用同一套滚动/选中夹取、鼠标按放滚轮、
 * 键盘导航、搜索解码、命中 zone 与高度不足时的紧凑降级。
 */

import {
	decodePrintableKey,
	matchesKey,
	truncateToWidth,
	visibleWidth,
	type KeyId,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { stripAnsi } from "./ansi.ts";
import { padInner, tailByWidth, type PickerLayout } from "./picker-layout.ts";
import { PALETTE_ACCENT, PALETTE_MUTED, RESET_FG, sgr } from "./theme.ts";

export interface PickerViewLayoutOptions {
	width: number;
	viewportRows: number;
	layout?: Pick<PickerLayout, "viewportRows" | "availableHeight">;
}

export interface ResolvedPickerViewport {
	availableHeight?: number;
	/** 实际可渲染的列表行数：不超过可用总高，至少 1。 */
	effectiveRows: number;
}

/** 读取动态布局的当前视口；未提供 layout 时沿用静态构造值。 */
export function resolvePickerViewport(
	layout: PickerViewLayoutOptions["layout"],
	fallbackRows: number,
): ResolvedPickerViewport {
	const fallback = Math.max(1, Math.trunc(fallbackRows) || 1);
	if (!layout) return { effectiveRows: fallback };
	const rows = Math.max(1, Math.trunc(layout.viewportRows()) || 1);
	const availableHeight = Math.max(1, Math.trunc(layout.availableHeight()) || 1);
	return { availableHeight, effectiveRows: Math.min(rows, availableHeight) };
}

/** 源引用 + 查询键命中时复用上次过滤结果（模型列表只在源或 query 变化时重算）。 */
export class PickerFilterCache<TSource, TResult> {
	private source: TSource | undefined;
	private key: string | undefined;
	private value: TResult | undefined;
	private hasValue = false;

	get(source: TSource, key: string, compute: () => TResult): TResult {
		if (this.hasValue && this.source === source && this.key === key) {
			return this.value as TResult;
		}
		const value = compute();
		this.source = source;
		this.key = key;
		this.value = value;
		this.hasValue = true;
		return value;
	}

	clear(): void {
		this.source = undefined;
		this.key = undefined;
		this.value = undefined;
		this.hasValue = false;
	}
}

/** 列表选中项与滚动偏移的状态；所有夹取规则只有这一份。 */
export class PickerListState {
	activeIndex = 0;
	scrollOffset = 0;

	reset(): void {
		this.activeIndex = 0;
		this.scrollOffset = 0;
	}

	/** 夹取选中与滚动；preserveActive 供渲染跟随，避免压低尚未加载完成的选中索引。 */
	clamp(totalItems: number, viewportRows: number, preserveActive = false): void {
		const rows = Math.max(1, Math.trunc(viewportRows) || 1);
		if (totalItems <= 0) {
			this.activeIndex = 0;
			this.scrollOffset = 0;
			return;
		}
		if (!preserveActive) {
			this.activeIndex = Math.max(0, Math.min(totalItems - 1, this.activeIndex));
		}
		const maxScroll = Math.max(0, totalItems - rows);
		this.scrollOffset = Math.max(0, Math.min(this.scrollOffset, maxScroll));
		if (this.activeIndex >= 0 && this.activeIndex < totalItems) {
			if (this.activeIndex < this.scrollOffset) {
				this.scrollOffset = this.activeIndex;
			} else if (this.activeIndex >= this.scrollOffset + rows) {
				this.scrollOffset = this.activeIndex - rows + 1;
			}
		}
	}

	setActive(index: number, totalItems: number, viewportRows: number): void {
		this.activeIndex = index;
		this.clamp(totalItems, viewportRows);
	}

	move(delta: number, totalItems: number, viewportRows: number): void {
		this.activeIndex += delta;
		this.clamp(totalItems, viewportRows);
	}
}

/** 回到搜索框尾部/删除一个码点（不拆 emoji 代理对）。 */
export function backspacePickerQuery(query: string): string {
	return Array.from(query).slice(0, -1).join("");
}

export type PickerSearchMode = "file" | "model";

/** 共享搜索输入解码：括号粘贴、增强键盘、剥色与按弹窗类型归一化控制字符。 */
export function decodePickerSearchText(data: string, mode: PickerSearchMode): string | undefined {
	const paste = data.startsWith("\x1b[200~") && data.endsWith("\x1b[201~");
	let text = paste ? data.slice(6, -6) : decodePrintableKey(data) ?? data;
	if (text.startsWith("\x1b")) return undefined;
	text = stripAnsi(text);
	if (mode === "file") {
		text = text.replace(/\s+/gu, " ");
		if (!text || /[\x00-\x1f\x7f]/u.test(text)) return undefined;
	} else {
		text = text.replace(/[\r\n\t]+/gu, " ").replace(/[\x00-\x1f\x7f]/gu, "");
		if (!text) return undefined;
	}
	return text;
}

export function buildPickerSearchRow(
	query: string,
	innerWidth: number,
	wrap: (inner: string) => string,
): string {
	const prefix = "搜索：";
	const qAvail = Math.max(2, innerWidth - visibleWidth(prefix) - 2);
	const tail = tailByWidth(query, qAvail);
	const colored = `${sgr(PALETTE_ACCENT)}${tail}▌${RESET_FG}`;
	return wrap(padInner(`${sgr(PALETTE_MUTED)}${prefix}${RESET_FG}${colored}`, innerWidth));
}

export interface PickerStatusFooterResult {
	line: string;
	closeLabel?: string;
	/** 相对整行的关闭按钮列区间（左闭右开）；未画出完整关闭文案时为 0..0。 */
	closeRange: { start: number; end: number };
}

/**
 * 模型 / 思考弹窗共用的底栏：左侧状态提示 + 右侧关闭按钮 + 精确热区。
 * 关闭按钮只从能完整放下的候选文案中选（先 `[关闭]` 后短版 `关闭`）；
 * 放不下就省略按钮并清零热区，绝不让被截断的省略号仍可点击。
 */
export function buildPickerStatusFooter(opts: {
	innerWidth: number;
	wrap: (inner: string) => string;
	/** 已着色的状态提示；空串表示无提示。 */
	status?: string;
	closeLabels?: readonly string[];
}): PickerStatusFooterResult {
	const innerWidth = Number.isFinite(opts.innerWidth) ? Math.max(0, Math.trunc(opts.innerWidth)) : 0;
	const labels = opts.closeLabels ?? ["[关闭]", "关闭"];
	const statusRaw = opts.status ?? "";
	let closeLabel: string | undefined;
	let closeW = 0;
	for (const label of labels) {
		const w = visibleWidth(label);
		if (w > 0 && w <= innerWidth) {
			closeLabel = label;
			closeW = w;
			break;
		}
	}
	if (!closeLabel) {
		const statusFit = statusRaw ? truncateToWidth(statusRaw, innerWidth, "…") : "";
		return {
			line: opts.wrap(padInner(statusFit, innerWidth)),
			closeRange: { start: 0, end: 0 },
		};
	}
	// 有状态提示时至少与关闭按钮隔开 2 列；宽度不够则省略提示，但保留完整按钮。
	const statusBudget = innerWidth - closeW - 2;
	const statusFit = statusRaw && statusBudget > 0
		? truncateToWidth(statusRaw, statusBudget, "…")
		: "";
	const statusW = visibleWidth(statusFit);
	const gap = Math.max(0, innerWidth - closeW - statusW);
	const closeStyled = `${sgr(PALETTE_ACCENT)}${closeLabel}${RESET_FG}`;
	const line = opts.wrap(padInner(`${statusFit}${" ".repeat(gap)}${closeStyled}`, innerWidth));
	// 关闭按钮完整放进 innerWidth 时宽度至少 4，此时 pickerFrame 一定有左侧 1 列边框。
	const start = 1 + innerWidth - closeW;
	return {
		line,
		closeLabel,
		closeRange: { start, end: start + closeW },
	};
}

export function isPickerCloseKey(data: string, extraKeys: readonly KeyId[] = []): boolean {
	if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) return true;
	return extraKeys.some((key) => matchesKey(data, key));
}

export interface PickerNavigationOptions {
	viewportRows: number;
	onMove: (delta: number) => void;
	onEnter: () => void;
	allowPage?: boolean;
}

/** 共享键盘导航（↑↓、可选 PgUp/PgDn、Enter）；Esc/搜索输入由调用方处理。 */
export function handlePickerNavigationKey(data: string, opts: PickerNavigationOptions): boolean {
	const rows = Math.max(1, Math.trunc(opts.viewportRows) || 1);
	if (matchesKey(data, "up")) {
		opts.onMove(-1);
		return true;
	}
	if (matchesKey(data, "down")) {
		opts.onMove(1);
		return true;
	}
	if (opts.allowPage && matchesKey(data, "pageUp")) {
		opts.onMove(-rows);
		return true;
	}
	if (opts.allowPage && matchesKey(data, "pageDown")) {
		opts.onMove(rows);
		return true;
	}
	if (matchesKey(data, "enter")) {
		opts.onEnter();
		return true;
	}
	return false;
}

export interface PickerMouseOptions {
	onWheel: (direction: -1 | 1) => void;
	onClick: (event: TuiMouseEvent) => void;
}

/** 共享鼠标按放/滚轮夹取；点击命中由调用方按自身 hitTest 分派。 */
export function handlePickerListMouse(
	event: TuiMouseEvent,
	opts: PickerMouseOptions,
): TuiMouseEventResult | undefined {
	if (event.type === "wheel") {
		const direction: -1 | 1 = (event.wheelDelta ?? 0) < 0 ? -1 : 1;
		opts.onWheel(direction);
		return { handled: true, render: true };
	}
	if (event.button !== "left") return undefined;
	if (event.type === "press" || event.type === "release") return { handled: true };
	if (event.type !== "click") return undefined;
	opts.onClick(event);
	return { handled: true };
}

export type PickerSectionRole = "top" | "header" | "list" | "status" | "footer" | "bottom";

export interface PickerPanelSection {
	role: PickerSectionRole;
	rows: readonly string[];
	/** 高度不足时保留优先级，越小越先保留；列表行永远最先保留。 */
	priority?: number;
}

export interface ComposedPickerPanel {
	lines: string[];
	firstRow: Partial<Record<PickerSectionRole, number>>;
	listStart: number;
	listRows: number;
	footerRow: number;
	height: number;
}

const DEFAULT_SECTION_PRIORITY: Record<PickerSectionRole, number> = {
	list: 0,
	footer: 15,
	top: 20,
	bottom: 21,
	status: 25,
	header: 40,
};

/**
 * 拼装弹窗行并按 availableHeight 做紧凑降级：
 * 先保住列表（至少 1 行、尽量不裁可用选择项），余量再按优先级整块保留边框/按钮/状态/头部。
 * 返回实际行号（listStart/footerRow/height），命中测试直接消费，不重抄行号。
 */
export function composePickerPanel(
	sections: readonly PickerPanelSection[],
	availableHeight?: number,
): ComposedPickerPanel {
	const budget = availableHeight === undefined || !Number.isFinite(availableHeight)
		? undefined
		: Math.max(1, Math.trunc(availableHeight));
	const totalRows = sections.reduce((sum, section) => sum + section.rows.length, 0);
	const compact = budget !== undefined && totalRows > budget;
	const listIndex = sections.findIndex((section) => section.role === "list");
	const include = sections.map(() => true);
	let listTake = listIndex >= 0 ? sections[listIndex]!.rows.length : 0;

	if (compact && budget !== undefined) {
		for (let index = 0; index < include.length; index += 1) include[index] = false;
		listTake = listIndex >= 0 ? Math.min(sections[listIndex]!.rows.length, budget) : 0;
		if (listIndex >= 0 && listTake > 0) include[listIndex] = true;

		let remaining = budget - listTake;
		const optional = sections
			.map((section, index) => ({
				section,
				index,
				priority: section.priority ?? DEFAULT_SECTION_PRIORITY[section.role],
			}))
			.filter(({ section }) => section.role !== "list")
			.sort((a, b) => a.priority - b.priority || a.index - b.index);
		for (const { section, index } of optional) {
			if (section.rows.length <= remaining) {
				include[index] = true;
				remaining -= section.rows.length;
			}
		}
	}

	const lines: string[] = [];
	const firstRow: Partial<Record<PickerSectionRole, number>> = {};
	let listStart = -1;
	let listRows = 0;
	let footerRow = -1;
	for (let index = 0; index < sections.length; index += 1) {
		if (!include[index]) continue;
		const section = sections[index]!;
		const rows = section.role === "list" ? section.rows.slice(0, listTake) : section.rows;
		if (rows.length === 0) continue;
		if (firstRow[section.role] === undefined) firstRow[section.role] = lines.length;
		if (section.role === "list") {
			if (listStart < 0) listStart = lines.length;
			listRows += rows.length;
		}
		if (section.role === "footer" && footerRow < 0) footerRow = lines.length;
		lines.push(...rows);
	}
	return {
		lines,
		firstRow,
		listStart: listStart < 0 ? 0 : listStart,
		listRows,
		footerRow,
		height: lines.length,
	};
}

export interface PickerHitGeometry {
	width: number;
	innerWidth: number;
	height: number;
	viewportRows: number;
	scrollOffset: number;
	totalItems: number;
	listStart: number;
	footerRow: number;
	positionRow: number;
	positionRange: { start: number; end: number };
}

export type PickerHitZone =
	| { kind: "position" }
	| { kind: "list"; index: number }
	| { kind: "footer" }
	| { kind: "none" };

/** 统一命中规则：只认实际渲染返回的行号与范围，隐藏掉的按钮/位置不会命中。 */
export function resolvePickerHit(x: number, y: number, geom: PickerHitGeometry): PickerHitZone {
	if (x < 0 || x >= geom.width || y < 0 || y >= geom.height) return { kind: "none" };
	if (
		geom.positionRow >= 0
		&& y === geom.positionRow
		&& x >= geom.positionRange.start
		&& x < geom.positionRange.end
	) {
		return { kind: "position" };
	}
	if (y >= geom.listStart && y < geom.listStart + geom.viewportRows) {
		const index = geom.scrollOffset + (y - geom.listStart);
		if (index >= 0 && index < geom.totalItems) return { kind: "list", index };
		return { kind: "none" };
	}
	if (geom.footerRow >= 0 && y === geom.footerRow) return { kind: "footer" };
	return { kind: "none" };
}
