/**
 * overlay 面板基建：居中浮层的外框、滚动、键位。
 *
 * `openOverlay` 为上下文、资源、兼容性与历史视图共用边框、标题、底部提示、滚动键与弹窗内划选自动复制。
 * 会话信息面板和工具结果弹窗保留各自的交互组件。
 *
 * 约定：
 *   - 面板宽度在打开时按内容算一次（`overlayOptions` 只解析一次），内容变化只重排；
 *   - `rebuild(innerWidth)` 在宽度变化时被调用一次（Markdown 之类需要按内宽重排）；
 *   - 认不出的按键交回调用方（`onKey`），它可以直接关闭面板。
 */

import {
	isKeyRelease,
	matchesKey,
	truncateToWidth,
	visibleWidth,
	type Component,
	type OverlayOptions,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { copyToClipboard, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { stripAnsi } from "./ansi.ts";
import {
	FRAME_EXTRA,
	ROW_PREFIX_WIDTH,
	framePanel,
	clampScroll,
	readTerminalSize,
	terminalInnerWidth,
} from "./panel-chrome.ts";
import { OverlaySelector } from "./text-selection.ts";

/** 浮层内宽的下限 / 上限（不含边框）。 */
const MIN_OVERLAY_INNER = 30;
const MAX_OVERLAY_INNER = 110;

/** 底行默认键位提示。 */
export const OVERLAY_HINT = "↑↓ 滚动 · PgUp/PgDn 翻页 · g/G 首尾 · Esc 关闭";

/** 一次浮层的内容：调用方只需要给出这些。 */
interface OverlaySpec {
	/** 顶行标题（`framePanel` 会加两侧装饰）；内容变了需要改标题时给函数。 */
	title: string | (() => string);
	/** 已渲染好的内容行（不含边框）。 */
	lines: readonly string[];
	/** 底行键位提示；省略时用 `OVERLAY_HINT`。内容变了需要改提示时给函数。 */
	hint?: string | (() => string);
	/** 宽度变化时重排（参数是内宽，不含边框）；省略时沿用 `lines`。 */
	rebuild?(innerWidth: number): readonly string[];
	/**
	 * 固定内宽（不含边框）。省略时按内容自适应；传了就夹在 [30,110]。
	 * 上下文面板用它锁默认 90（窄终端最低 60），避免网格与三列明细随内容抖动。
	 */
	innerWidth?: number;
	/**
	 * 滚动键以外的按键。返回：
	 *   - `"close"`：关闭面板；
	 *   - `"rerender"`：内容变了，重排并重绘；
	 *   - `{ scrollTo }`：跳到内容第 `scrollTo` 行（面板自己算锚点，基建只管设位置）；
	 *   - `"handled"` / `undefined`：不处理（交给 pi 或忽略）。
	 */
	onKey?(
		data: string,
		top: number,
	): "close" | "rerender" | "handled" | undefined | { scrollTo: number; rerender?: boolean };
	/** 打开时停在内容末尾（读历史默认看最近一轮）。省略时停在开头。 */
	startAtEnd?: boolean;
}

/** 导航键的语义（纯函数，方便单测）。 */
type OverlayNav = "up" | "down" | "pageUp" | "pageDown" | "home" | "end" | "close" | undefined;

export function overlayNavAction(data: string): OverlayNav {
	if (matchesKey(data, "up") || data === "k") return "up";
	if (matchesKey(data, "down") || data === "j") return "down";
	if (matchesKey(data, "pageup" as never)) return "pageUp";
	if (matchesKey(data, "pagedown" as never)) return "pageDown";
	if (matchesKey(data, "home") || data === "g") return "home";
	if (matchesKey(data, "end") || data === "G") return "end";
	if (matchesKey(data, "escape") || data === "q") return "close";
	return undefined;
}

export class OverlayPanelView implements Component {
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly spec: OverlaySpec;
	private readonly done: () => void;
	/** 当前内容行（rebuild 之后是重排过的）。 */
	private lines: readonly string[];
	/** 盒高上限（含 2 行边框）；`openOverlay` 注入实时 getter，固定调用方直接给数值。 */
	private boxCap: number | (() => number) = 3;
	/** 上一次渲染的宽度（含边框）。 */
	private width = 0;
	private top = 0;
	private readonly selector: OverlaySelector;
	private lastInner = 80;
	private lastLeftPrefix = ROW_PREFIX_WIDTH;
	private lastBodyStartY = 1;
	private lastVisibleRows = 1;
	private lastBordered = true;

	constructor(
		tui: TUI,
		theme: Theme,
		spec: OverlaySpec,
		done: () => void,
		copyText: (text: string) => Promise<unknown> = copyToClipboard,
	) {
		this.tui = tui;
		this.theme = theme;
		this.spec = spec;
		this.done = done;
		this.lines = spec.lines;
		this.top = spec.startAtEnd ? Number.MAX_SAFE_INTEGER : 0;
		this.selector = new OverlaySelector({
			lines: () => this.lines,
			innerWidth: () => this.lastInner,
			leftPrefix: () => this.lastLeftPrefix,
			bodyStartY: () => this.lastBodyStartY,
			top: () => this.top,
			setTop: (top) => { this.top = top; },
			viewportRows: () => this.lastVisibleRows,
			copyText,
			requestRender: () => this.tui.requestRender(),
		});
	}

	invalidate(): void {
		this.width = 0;
	}

	/** 组件希望占的宽度（含边框）：由内容最长行决定，供 overlayOptions 居中。 */
	preferredWidth(): number {
		return overlayWidthFor({ ...this.spec, lines: this.lines });
	}

	/** 内容变了：标记宽度失效，下一帧重排并重绘。 */
	private refresh(): void {
		this.width = 0;
		this.tui.requestRender();
	}

	/** 盒高上限（含 2 行边框）由 `openOverlay` 按区域算好后注入；也可传实时 getter。 */
	setBoxCap(boxCap: number | (() => number)): void {
		this.boxCap = boxCap;
	}

	private currentBoxCap(rows = readTerminalSize(this.tui, { cols: 0, rows: 0 }).rows): number {
		const raw = typeof this.boxCap === "function" ? this.boxCap() : this.boxCap;
		const cap = Math.max(1, Math.floor(Number.isFinite(raw) ? raw : 1));
		return rows > 0 ? Math.min(cap, rows) : cap;
	}

	private viewport(cap = this.currentBoxCap()): number {
		const total = this.lines.length;
		if (!this.lastBordered) return Math.max(1, Math.min(total, cap));
		return cap < 3 ? 0 : Math.max(1, Math.min(total, cap - 2));
	}

	render(width: number): string[] {
		const terminal = readTerminalSize(this.tui, { cols: 0, rows: 0 });
		const requested = Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 1;
		const totalW = terminal.cols > 0 ? Math.min(requested, terminal.cols) : requested;
		const bordered = totalW >= FRAME_EXTRA + 1;
		const inner = bordered ? totalW - FRAME_EXTRA : totalW;
		if (this.width !== totalW) {
			this.width = totalW;
			this.lines = this.spec.rebuild?.(inner) ?? this.spec.lines;
			this.selector.reset(false);
		}
		this.lastBordered = bordered;
		const cap = this.currentBoxCap(terminal.rows);
		const viewport = this.viewport(cap);
		this.top = clampScroll(this.top, this.lines.length, Math.max(1, viewport));
		this.lastInner = inner;
		this.lastLeftPrefix = bordered ? ROW_PREFIX_WIDTH : 0;
		this.lastBodyStartY = bordered ? 1 : 0;

		if (!bordered) {
			const out = this.lines
				.slice(this.top, this.top + viewport)
				.map((text, i) => truncateToWidth(this.selector.highlightRow(text, this.top + i, inner), inner, "…"));
			this.lastVisibleRows = out.length;
			return out;
		}

		const baseHint = this.spec.hint === undefined
			? OVERLAY_HINT
			: typeof this.spec.hint === "function"
				? this.spec.hint()
				: this.spec.hint;
		const notice = this.selector.notice;
		const hint = notice
			? this.theme.fg(notice.ok ? "success" : "error", `${notice.text} · Esc 关闭`)
			: baseHint;
		const framed = framePanel(
			this.lines.map((text, i) => ({ text: this.selector.highlightRow(text, i, inner) })),
			inner,
			this.theme,
			typeof this.spec.title === "function" ? this.spec.title() : this.spec.title,
			hint,
			viewport,
			this.top,
		);
		const capped = cap === 1 ? framed.slice(0, 1) : framed;
		this.lastVisibleRows = Math.max(0, capped.length - (cap === 1 ? 1 : 2));
		return capped;
	}

	handleInput(data: string): void {
		if (isKeyRelease(data)) return;
		this.selector.reset();
		this.tui.requestRender();
		const action = overlayNavAction(data);
		if (action === "close") {
			this.done();
			return;
		}
		if (action !== undefined) {
			this.scroll(action);
			return;
		}
		const extra = this.spec.onKey?.(data, this.top);
		if (extra === "close") {
			this.done();
			return;
		}
		if (extra === "rerender") {
			this.refresh();
			return;
		}
		if (extra !== undefined && typeof extra === "object") {
			if (extra.rerender) this.width = 0;
			const before = this.top;
			this.top = extra.scrollTo;
			if (extra.rerender || this.top !== before) this.tui.requestRender();
		}
	}

	/** 滚轮照旧滚动；正文内左键划选交给共享选区状态机（松手自动复制）。 */
	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.type === "wheel") {
			this.selector.reset(false);
			const before = this.top;
			const delta = event.wheelDelta ?? 0;
			const viewport = Math.max(1, this.viewport());
			this.top = clampScroll(this.top + delta, this.lines.length, viewport);
			if (this.top !== before) this.tui.requestRender();
			return { handled: true, render: this.top !== before };
		}
		return this.selector.handleMouse(event);
	}

	private scroll(action: Exclude<OverlayNav, undefined | "close">): void {
		const viewport = Math.max(1, this.viewport());
		const page = Math.max(1, viewport - 1);
		const before = this.top;
		switch (action) {
			case "up":
				this.top -= 1;
				break;
			case "down":
				this.top += 1;
				break;
			case "pageUp":
				this.top -= page;
				break;
			case "pageDown":
				this.top += page;
				break;
			case "home":
				this.top = 0;
				break;
			case "end":
				this.top = this.lines.length;
				break;
		}
		this.top = clampScroll(this.top, this.lines.length, viewport);
		if (this.top !== before) this.tui.requestRender();
	}
}

/** 按内容（或调用方指定）算浮层内宽，夹在 min/max 之间。 */
function overlayInnerWidth(spec: OverlaySpec): number {
	const widest = spec.lines.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	const wanted = spec.innerWidth ?? widest;
	return Math.min(MAX_OVERLAY_INNER, Math.max(MIN_OVERLAY_INNER, Math.round(wanted)));
}

/** 终端能给的内宽：`终端列数 - 边框 - 边距`，再夹到 `maxInner` 与浮层上限。 */
export function overlayInnerWidthForTerminal(terminalCols: number, maxInner = MAX_OVERLAY_INNER): number {
	return Math.max(1, Math.min(MAX_OVERLAY_INNER, maxInner, terminalInnerWidth(terminalCols)));
}

/** 按内容（或调用方指定）算浮层宽度（含边框）。 */
export function overlayWidthFor(spec: OverlaySpec): number {
	return overlayInnerWidth(spec) + FRAME_EXTRA;
}

/** 区域内上边界留几行（0 = 顶到终端第 0 行）。 */
const REGION_TOP = 1;
/** 区域居中后再整体上移几行（顶到上界为止）。 */
const REGION_BIAS = 2;
/** 扫不到输入框时，底部 dock 按几行估算。 */
const DOCK_FALLBACK_ROWS = 8;


/** `TuiAltScreen.getScreenLines()`（公开方法；测试桩没有就给空数组）。 */
function screenLinesOf(tui: TUI): string[] {
	const fn = (tui as unknown as { getScreenLines?: () => string[] }).getScreenLines;
	try {
		const lines = typeof fn === "function" ? fn.call(tui) : [];
		return Array.isArray(lines) ? lines : [];
	} catch {
		return [];
	}
}

/** 从上一帧屏幕行里找输入框（圆角框）的上边框：从下往上找最后一条以 `╭` 开头的行。 */
function editorTopRow(screenLines: readonly string[]): number | undefined {
	for (let i = screenLines.length - 1; i >= 0; i -= 1) {
		if (stripAnsi(screenLines[i] ?? "").trimStart().startsWith("╭")) return i;
	}
	return undefined;
}

/**
 * `openOverlay` 面板的定位区域：**终端第 1 行 ~ 输入框上边框**（首行留空）。
 *
 * 扫不到输入框（关了圆角编辑器 / 拿不到屏幕）时按底部 8 行估算 dock。
 * 纯函数，方便单测。
 */
export function overlayRegion(
	screenLines: readonly string[],
	terminalRows: number,
): { top: number; bottom: number } {
	const start = Math.max(0, Math.min(REGION_TOP, Math.max(0, terminalRows - 1)));
	const found = editorTopRow(screenLines);
	const candidate = found ?? terminalRows - DOCK_FALLBACK_ROWS;
	const bottom = Math.min(terminalRows, Math.max(start + 3, Math.floor(candidate)));
	return { top: start, bottom };
}

/**
 * 打开一个浮层：外框、滚动、键位、尺寸与定位都由这里管，调用方只给内容。
 *
 * 统一策略（所有 `openOverlay` 面板一致）：
 *   - **宽度**：内容自适应（`innerWidth` 固定内宽仅供按固定宽度排版的面板用，如 `/context` 的网格），
 *     随实时终端列数夹取；
 *   - **高度**：`min(内容行数 + 2 边框, 区域高 − 2)`，随实时终端行数夹取；
 *   - **定位**：水平居中；垂直在「终端第 1 行 ~ 输入框上边框」区域里居中，再上移 `REGION_BIAS` 行。
 *     `margin` 圈区域 + `row:"50%"` 交给 pi 居中/夹取，不写死绝对行号。
 *
 * pi 只在挂载时解析一次 `overlayOptions`；返回对象用 getter 实时重算，布局与 view 盒高同源。
 * 区域在挂载时读一次屏幕找输入框，缩放时按打开时锚定的底部留白平移，不重复 `getScreenLines()`
 * （避免读到浮层自身或宿主重入）。
 */
export async function openOverlay(ctx: ExtensionContext, spec: OverlaySpec): Promise<void> {
	if (ctx.mode !== "tui") return;
	const preferredWidth = overlayWidthFor(spec);
	let layout: OverlayOptions = {};

	await ctx.ui.custom(
		(tui, theme, _keybindings, done) => {
			const view = new OverlayPanelView(tui, theme, spec, () => done(undefined));
			const initial = readTerminalSize(tui, { cols: 0, rows: 24 });
			const initialRegion = overlayRegion(screenLinesOf(tui), initial.rows);
			const bottomGap = Math.max(0, initial.rows - initialRegion.bottom);
			let cached: {
				size: string;
				width: number;
				maxHeight: number;
				margin: { top: number; bottom: number; left: number; right: number };
			} | undefined;
			const metrics = () => {
				const size = readTerminalSize(tui, { cols: 0, rows: 24 });
				const key = `${size.cols}x${size.rows}`;
				if (cached?.size === key) return cached;
				const rows = size.rows;
				const width = size.cols > 0
					? Math.max(1, Math.min(preferredWidth, terminalInnerWidth(size.cols) + FRAME_EXTRA))
					: preferredWidth;
				const start = Math.max(0, Math.min(REGION_TOP, Math.max(0, rows - 1)));
				const bottom = Math.min(rows, Math.max(start + 3, Math.floor(rows - bottomGap)));
				const regionHeight = Math.max(1, bottom - start);
				// 区域内上下各留 1 行呼吸；盒高上限 = min(区域高, max(3, 区域高 − 2))。
				const maxHeight = Math.max(1, Math.min(regionHeight, Math.max(3, regionHeight - 2)));
				cached = {
					size: key,
					width,
					maxHeight,
					margin: { top: start, bottom: Math.max(0, rows - bottom), left: 1, right: 1 },
				};
				return cached;
			};
			layout = {
				get width() { return metrics().width; },
				get maxHeight() { return metrics().maxHeight; },
				get margin() { return metrics().margin; },
				row: "50%",
				offsetY: -REGION_BIAS,
			};
			// 盒高上限与 layout.maxHeight 同源（同一份实时 metrics）。
			view.setBoxCap(() => metrics().maxHeight);
			return view;
		},
		{
			overlay: true,
			overlayOptions: () => layout,
		},
	);
}
