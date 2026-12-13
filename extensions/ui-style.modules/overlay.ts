/**
 * overlay 面板基建：居中浮层的外框、滚动、键位。
 *
 * pi 的弹窗层（`ctx.ui.custom(..., { overlay: true })`）只提供"浮在上面 + 收键盘"，
 * 边框、标题、底部提示、滚动窗口、`↑↓/PgUp/PgDn/Home/End/Esc` 这些每个面板都要
 * 自己写。信息面板已经把这一套长在自己身上（900 行里的相当一部分）；这个模块把它
 * 抽出来，让后来的面板只提供"标题 + 行 + 可选按键"。
 *
 * 约定：
 *   - 面板宽度在打开时按内容算一次（`overlayOptions` 只解析一次），内容变化只重排；
 *   - `rebuild(innerWidth)` 在宽度变化时被调用一次（Markdown 之类需要按内宽重排）；
 *   - 认不出的按键交回调用方（`onKey`），它可以直接关闭面板。
 */

import { isKeyRelease, matchesKey, visibleWidth, type Component, type TUI } from "@earendil-works/pi-tui";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { FRAME_EXTRA, framePanel, panelViewport, clampScroll, TERMINAL_MARGIN } from "./info-panel-view.ts";

/** 浮层内宽的下限 / 上限（不含边框）。 */
const MIN_OVERLAY_INNER = 30;
const MAX_OVERLAY_INNER = 110;

/** 底行默认键位提示。 */
export const OVERLAY_HINT = "↑↓ 滚动 · PgUp/PgDn 翻页 · g/G 首尾 · Esc 关闭";

/** 一次浮层的内容：调用方只需要给出这些。 */
export interface OverlaySpec {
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
	 * 上下文面板用它锁 74，避免网格与两列明细随内容抖动。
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
	/** 上下各留几行空白（默认 1，与其它面板一致）。左右固定 1。 */
	verticalMargin?: number;
	/** 浮层最大高度（透传给 pi 的 `overlayOptions.maxHeight`，默认 `"95%"`）。 */
	maxHeight?: number | `${number}%`;
	/**
	 * 在一个子区域里居中（而不是整个终端居中）。
	 *
	 * 打开时调用一次，返回 `{ top, bottom }`（终端行号，`bottom` 不含）。pi 的
	 * `overlayOptions` 只解析一次，所以区域也在那一刻定死；返回 undefined 时退回
	 * 原来的「整屏居中 + verticalMargin」。
	 */
	region?(tui: TUI): { top: number; bottom: number } | undefined;
	/** 在区域内居中的基础上再上移几行（默认 0；顶到区域上界为止）。 */
	regionBias?: number;
}

/** 导航键的语义（纯函数，方便单测）。 */
export type OverlayNav = "up" | "down" | "pageUp" | "pageDown" | "home" | "end" | "close" | undefined;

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
	/** 子区域模式下的盒高上限（含 2 行边框）；undefined = 按终端/maxHeight 算。 */
	private boxCap: number | undefined;
	/** 上一次渲染的宽度（含边框）；0 = 需要重排。 */
	private width = 0;
	private top = 0;

	constructor(tui: TUI, theme: Theme, spec: OverlaySpec, done: () => void) {
		this.tui = tui;
		this.theme = theme;
		this.spec = spec;
		this.done = done;
		this.lines = spec.lines;
		this.width = 0;
		this.top = spec.startAtEnd ? Number.MAX_SAFE_INTEGER : 0;
	}

	invalidate(): void {
		this.width = 0;
	}

	/** 组件希望占的宽度（含边框）：由内容最长行决定，供 overlayOptions 居中。 */
	preferredWidth(): number {
		return overlayWidthFor({ ...this.spec, lines: this.lines });
	}

	private terminalRows(): number {
		const rows = (this.tui as unknown as { terminal?: { rows?: number } }).terminal?.rows;
		return typeof rows === "number" && rows > 0 ? rows : 24;
	}

	/** 内容变了：标记宽度失效，下一帧重排并重绘。 */
	private refresh(): void {
		this.width = 0;
		this.tui.requestRender();
	}

	/** 浮层最大盒子高度（含 2 行边框）：`min(终端 − 上下留白, maxHeight 百分比)`。 */
	/** 子区域模式：盒高上限由 `openOverlay` 定，viewport 直接按它算。 */
	setBoxCap(boxCap: number | undefined): void {
		this.boxCap = boxCap;
	}

	/** 当前内容总行数（`openOverlay` 算盒子高度用）。 */
	get contentLineCount(): number {
		return this.lines.length;
	}

	private maxBoxHeight(): number {
		const rows = this.terminalRows();
		const margin = this.spec.verticalMargin ?? 1;
		const maxHeight = this.spec.maxHeight ?? "95%";
		const value = typeof maxHeight === "number" ? maxHeight : Math.floor((rows * Number.parseFloat(maxHeight)) / 100);
		return Math.max(3, Math.min(rows - margin * 2, Number.isFinite(value) ? value : rows));
	}

	private viewport(): number {
		if (this.boxCap !== undefined) {
			return Math.max(1, Math.min(this.lines.length, Math.max(1, this.boxCap - 2)));
		}
		// 2 行边框 + 上下留白；留白按面板配置（默认 1，与 `panelViewport` 的 4 一致）。
		const margin = this.spec.verticalMargin ?? 1;
		return panelViewport(this.terminalRows(), this.lines.length, 2 + margin * 2, this.maxBoxHeight());
	}

	render(width: number): string[] {
		const effective = Math.max(FRAME_EXTRA + 1, width);
		if (this.width !== effective) {
			this.width = effective;
			const inner = effective - FRAME_EXTRA;
			this.lines = this.spec.rebuild?.(inner) ?? this.spec.lines;
		}
		const viewport = this.viewport();
		this.top = clampScroll(this.top, this.lines.length, viewport);
		return framePanel(
			this.lines.map((text) => ({ text })),
			effective - FRAME_EXTRA,
			this.theme,
			typeof this.spec.title === "function" ? this.spec.title() : this.spec.title,
			(this.spec.hint === undefined
				? OVERLAY_HINT
				: typeof this.spec.hint === "function"
					? this.spec.hint()
					: this.spec.hint),
			viewport,
			this.top,
		);
	}

	handleInput(data: string): void {
		if (isKeyRelease(data)) return;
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
			// 内容可能换了（`rerender`）：先把宽度作废，下一帧由 `rebuild` 重排；
			// 目标行号交给那一帧的 `clampScroll` 收口。
			if (extra.rerender) this.width = 0;
			const before = this.top;
			this.top = extra.scrollTo;
			if (extra.rerender || this.top !== before) this.tui.requestRender();
		}
	}

	/** 鼠标只认滚轮：点击/拖动在只读面板里没有语义。 */
	handleMouse(event: { type?: string; wheelDelta?: number }): { handled: boolean; render?: boolean } | undefined {
		if (event?.type !== "wheel") return undefined;
		const before = this.top;
		const delta = event.wheelDelta ?? 0;
		const viewport = this.viewport();
		this.top = clampScroll(this.top + delta, this.lines.length, viewport);
		if (this.top !== before) this.tui.requestRender();
		return { handled: true, render: this.top !== before };
	}

	private scroll(action: Exclude<OverlayNav, undefined | "close">): void {
		const viewport = this.viewport();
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
	return Math.max(1, Math.min(MAX_OVERLAY_INNER, maxInner, terminalCols - FRAME_EXTRA - TERMINAL_MARGIN));
}

/** 按内容（或调用方指定）算浮层宽度（含边框）。 */
export function overlayWidthFor(spec: OverlaySpec): number {
	return overlayInnerWidth(spec) + FRAME_EXTRA;
}

/**
 * 打开一个居中浮层：外框、滚动、键位都由这里管，调用方只给内容。
 *
 * 宽度在打开时按内容定一次（pi 只解析一次 `overlayOptions`）；内容变化时面板内部
 * 重排、不改盒子宽度——否则弹窗会在浮层里左右跳。
 */
export async function openOverlay(ctx: ExtensionContext, spec: OverlaySpec): Promise<void> {
	if (ctx.mode !== "tui") return;
	const width = overlayWidthFor(spec);
	// pi 在 factory 返回之后才解析 `overlayOptions`，所以这里可以先拿到 tui、
	// 量好区域，再把定位结果留给下面的闭包读。
	let positioned: {
		width: number;
		maxHeight: number | `${number}%`;
		/** 相对定位：由 margin 圈出区域，`row: "50%"` 让 pi 自己在区域里居中。 */
		row?: number | `${number}%`;
		offsetY?: number;
		margin: { top: number; bottom: number; left: number; right: number };
	} | undefined;

	await ctx.ui.custom(
		(tui, theme, _keybindings, done) => {
			const view = new OverlayPanelView(tui, theme, spec, () => done(undefined));
			const region = spec.region?.(tui);
			if (region !== undefined) {
				const rows = terminalRowsOf(tui);
				const top = Math.max(0, Math.min(rows - 3, Math.floor(region.top)));
				const bottom = Math.max(top + 3, Math.min(rows, Math.floor(region.bottom)));
				const regionHeight = bottom - top;
				// 区域里上下各留 1 行呼吸；盒高 = min(内容 + 边框, 区域 − 2)。
				const boxCap = Math.max(3, regionHeight - 2);
				view.setBoxCap(boxCap);
				const boxHeight = Math.min(view.contentLineCount, boxCap - 2) + 2;
				const bias = Math.max(0, Math.floor(spec.regionBias ?? 0));
				// 用**相对定位**而不是算死的绝对行号：margin 把可用区域圈成
				// [top, bottom)，`row:"50%"` 让 pi 在区域内居中（它会按盒高与终端高
				// 自己夹取），`offsetY` 再整体上移（顶到上界由 pi 的 clamp 兜住）。
				positioned = {
					width,
					maxHeight: boxCap,
					row: "50%",
					offsetY: bias > 0 ? -bias : 0,
					margin: { top, bottom: Math.max(0, rows - bottom), left: 1, right: 1 },
				};
			}
			return view;
		},
		{
			overlay: true,
			overlayOptions: () => {
				if (positioned !== undefined) return positioned;
				const margin = spec.verticalMargin ?? 1;
				return {
					width,
					maxHeight: spec.maxHeight ?? "95%",
					anchor: "center",
					margin: { top: margin, bottom: margin, left: 1, right: 1 },
				};
			},
		},
	);
}

/** 终端行数（拿不到就给 24 的安全默认值）。 */
function terminalRowsOf(tui: TUI): number {
	const rows = (tui as unknown as { terminal?: { rows?: number } }).terminal?.rows;
	return typeof rows === "number" && rows > 0 ? rows : 24;
}
