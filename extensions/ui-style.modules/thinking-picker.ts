/**
 * 状态栏思考等级点选列表：点击思考强度文字后紧贴其上方弹出（与模型选择列表同款交互）。
 *
 * - 档位口径复用 levels.ts 的 supportedThinkingLevels（与 alt+i 一致，按当前模型能力过滤）；
 * - 滚轮移动高亮、单击档位即切换（公开 pi.setThinkingLevel）并关闭；当前档位标绿 ●、点它直接关窗；
 * - 再点一次思考文字 toggle 关闭；也可点底栏 [关闭] 或按 Esc/Ctrl+C/Enter；关闭由宿主调 dispose() 清空状态；
 * - 无搜索框（档位最多 7 个一屏展示）、无定时器、无后台任务。
 */

import {
	visibleWidth,
	type Component,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { supportedThinkingLevels } from "./levels.ts";
import { createPickerLayout, padInner, pickerFrame } from "./picker-layout.ts";
import {
	PickerListState,
	buildPickerStatusFooter,
	composePickerPanel,
	handlePickerListMouse,
	handlePickerNavigationKey,
	isPickerCloseKey,
	resolvePickerHit,
	resolvePickerViewport,
	type PickerHitGeometry,
	type PickerViewLayoutOptions,
} from "./picker-list.ts";
import { isPickerOpen, togglePicker } from "./picker-coordinator.ts";
import { modelChangeBlock, modelChangeBlockMessage, notifyModelChangeBlocked } from "./model-selection.ts";
import { WidthKeyCache } from "./tail.ts";
import { highlightColumnRange } from "./text-selection.ts";
import { PALETTE_MUTED, PALETTE_OK, RESET_FG, sgr } from "./theme.ts";

export type ThinkingPickerHit = { kind: "level"; index: number } | { kind: "close" } | { kind: "none" };

export interface ThinkingPickerGeometry extends PickerHitGeometry {
	closeRange: { start: number; end: number };
}

export function buildThinkingPickerLayout(opts: {
	width: number;
	viewportRows: number;
	availableHeight?: number;
	levels: readonly string[];
	currentLevel: string;
	activeIndex: number;
	scrollOffset: number;
	statusMessage?: string;
	border: (text: string) => string;
}): { lines: string[]; geometry: ThinkingPickerGeometry } {
	const width = Math.max(1, Math.trunc(opts.width) || 1);
	const narrow = width <= 2;
	const frame = pickerFrame("思考等级", width, opts.border);
	const innerWidth = narrow ? width : frame.innerWidth;
	const wrap = narrow
		? (inner: string): string => padInner(inner, width)
		: frame.wrap;
	const vRows = Math.max(1, Math.trunc(opts.viewportRows) || 1);

	const listLines: string[] = [];
	const start = Math.max(0, Math.trunc(opts.scrollOffset) || 0);
	for (let i = 0; i < vRows; i += 1) {
		const idx = start + i;
		const lv = opts.levels[idx];
		let inner = padInner(" ", innerWidth);
		if (lv) {
			const mark = lv === opts.currentLevel ? `${sgr(PALETTE_OK)}●${RESET_FG} ` : "  ";
			const compactLabel = innerWidth <= 2;
			inner = padInner(compactLabel ? lv : `${mark}${lv}`, innerWidth);
			if (idx === opts.activeIndex) inner = highlightColumnRange(inner, 0, innerWidth);
		}
		listLines.push(wrap(inner));
	}

	const hint = opts.statusMessage ?? "点击切换";
	const footer = buildPickerStatusFooter({
		innerWidth,
		wrap,
		status: `${sgr(PALETTE_MUTED)}${hint}${RESET_FG}`,
	});

	const panel = composePickerPanel([
		{ role: "top", rows: [frame.top] },
		{ role: "list", rows: listLines },
		{ role: "footer", rows: [footer.line] },
		{ role: "bottom", rows: [frame.bottom] },
	], opts.availableHeight);
	const closeRange = panel.footerRow >= 0
		? footer.closeRange
		: { start: 0, end: 0 };

	return {
		lines: panel.lines,
		geometry: {
			width,
			innerWidth,
			height: panel.height,
			viewportRows: panel.listRows,
			scrollOffset: start,
			totalItems: opts.levels.length,
			listStart: panel.listStart,
			footerRow: panel.footerRow,
			positionRow: -1,
			positionRange: { start: 0, end: 0 },
			closeRange,
		},
	};
}

export function hitTestThinkingPicker(x: number, y: number, geom: ThinkingPickerGeometry): ThinkingPickerHit {
	const zone = resolvePickerHit(x, y, geom);
	if (zone.kind === "list") return { kind: "level", index: zone.index };
	if (
		zone.kind === "footer"
		&& x >= geom.closeRange.start
		&& x < geom.closeRange.end
	) {
		return { kind: "close" };
	}
	return { kind: "none" };
}

export class ThinkingPickerView implements Component {
	private readonly theme: Theme;
	private readonly preferredW: number;
	private readonly fixedVRows: number;
	private readonly layout?: PickerViewLayoutOptions["layout"];
	private readonly choose: (level: string) => void;
	private readonly onClose: () => void;
	private readonly requestRender: () => void;
	private readonly onDisposeHook?: () => void;
	private readonly list = new PickerListState();
	private readonly cache = new WidthKeyCache();

	private levels: string[];
	private currentLevel: string;
	private statusMessage: string | undefined;
	private geometry: ThinkingPickerGeometry;
	private disposed = false;

	constructor(opts: PickerViewLayoutOptions & {
		levels: string[];
		currentLevel: string;
		theme: Theme;
		choose: (level: string) => void;
		onClose: () => void;
		requestRender: () => void;
		onDispose?: () => void;
	}) {
		this.levels = opts.levels;
		this.currentLevel = opts.currentLevel;
		this.theme = opts.theme;
		this.preferredW = opts.width;
		this.fixedVRows = opts.viewportRows;
		this.layout = opts.layout;
		this.choose = opts.choose;
		this.onClose = opts.onClose;
		this.requestRender = opts.requestRender;
		this.onDisposeHook = opts.onDispose;
		const found = this.levels.indexOf(this.currentLevel);
		this.list.activeIndex = found >= 0 ? found : 0;
		this.clampActive();
		const initialViewport = resolvePickerViewport(this.layout, this.fixedVRows);
		this.geometry = buildThinkingPickerLayout({
			width: this.preferredW,
			viewportRows: initialViewport.effectiveRows,
			...(initialViewport.availableHeight !== undefined ? { availableHeight: initialViewport.availableHeight } : {}),
			levels: this.levels,
			currentLevel: this.currentLevel,
			activeIndex: this.list.activeIndex,
			scrollOffset: this.list.scrollOffset,
			border: (text) => text,
		}).geometry;
	}

	private viewportForLayout(): ReturnType<typeof resolvePickerViewport> {
		return resolvePickerViewport(this.layout, this.fixedVRows);
	}

	private effectiveViewportRows(): number {
		return this.viewportForLayout().effectiveRows;
	}

	private widthFor(width: number): number {
		const raw = Number.isFinite(width) && width > 0 ? Math.trunc(width) : this.preferredW;
		return Math.max(1, raw);
	}

	invalidate(): void {
		this.cache.invalidate();
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.levels = [];
		this.statusMessage = undefined;
		this.list.reset();
		this.invalidate();
		try { this.onDisposeHook?.(); } catch { /* ignore */ }
	}

	private clampActive(): void {
		this.list.clamp(this.levels.length, this.effectiveViewportRows());
	}

	private moveActive(delta: number): void {
		this.list.move(delta, this.levels.length, this.effectiveViewportRows());
		this.invalidate();
		this.requestRender();
	}

	private chooseIndex(index: number): void {
		if (this.disposed) return;
		const lv = this.levels[index];
		if (lv === undefined) return;
		this.list.setActive(index, this.levels.length, this.effectiveViewportRows());
		if (lv === this.currentLevel) {
			this.close();
			return;
		}
		try {
			this.choose(lv);
			this.close();
		} catch (error) {
			this.statusMessage = error instanceof Error && error.message ? error.message : `切换 ${lv} 失败`;
			this.invalidate();
			this.requestRender();
		}
	}

	close(): void {
		if (this.disposed) return;
		this.dispose();
		this.onClose();
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (this.disposed) return undefined;
		return handlePickerListMouse(event, {
			onWheel: (direction) => {
				this.list.move(direction, this.levels.length, this.effectiveViewportRows());
				this.invalidate();
				this.requestRender();
			},
			onClick: (clickEvent) => {
				const hit = hitTestThinkingPicker(clickEvent.x, clickEvent.y, this.geometry);
				if (hit.kind === "level") this.chooseIndex(hit.index);
				else if (hit.kind === "close") this.close();
			},
		});
	}

	handleInput(data: string): void {
		if (this.disposed) return;
		if (isPickerCloseKey(data)) {
			this.close();
			return;
		}
		handlePickerNavigationKey(data, {
			viewportRows: this.effectiveViewportRows(),
			onMove: (delta) => this.moveActive(delta),
			onEnter: () => this.chooseIndex(this.list.activeIndex),
		});
	}

	render(width: number): string[] {
		const w = this.widthFor(width);
		const viewport = this.viewportForLayout();
		const rows = viewport.effectiveRows;
		this.list.clamp(this.levels.length, rows, true);
		const key = [
			this.list.activeIndex,
			this.list.scrollOffset,
			rows,
			viewport.availableHeight ?? "n",
		].join("|");
		return this.cache.get(w, key, () => {
			const built = buildThinkingPickerLayout({
				width: w,
				viewportRows: rows,
				...(viewport.availableHeight !== undefined ? { availableHeight: viewport.availableHeight } : {}),
				levels: this.levels,
				currentLevel: this.currentLevel,
				activeIndex: this.list.activeIndex,
				scrollOffset: this.list.scrollOffset,
				...(this.statusMessage ? { statusMessage: this.statusMessage } : {}),
				border: (t) => this.theme.fg("muted", t),
			});
			this.geometry = built.geometry;
			return built.lines;
		});
	}
}

/** 打开思考等级列表；无搜索框，只有边框与底行三行固定开销。 */
export async function openThinkingPicker(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	anchor: { row: number; col: number },
): Promise<void> {
	// 同一入口重按是关闭，不能被忙/生成中挡住；新开才检查真实入口。
	if (!isPickerOpen("thinking")) {
		const blocked = modelChangeBlock(ctx);
		if (blocked) {
			notifyModelChangeBlocked(ctx, blocked);
			return;
		}
	}
	await togglePicker(ctx, "thinking", (options) => {
		const { theme, size, lifecycle } = options;
		const levels = supportedThinkingLevels(ctx.model as Parameters<typeof supportedThinkingLevels>[0]);
		const preferredWidth = Math.max(28, ...levels.map((l) => visibleWidth(l) + 8));
		const picker = createPickerLayout({
			kind: "thinking",
			size,
			anchor,
			itemCount: levels.length,
			preferredWidth,
		});
		const view = new ThinkingPickerView({
			levels,
			currentLevel: pi.getThinkingLevel(),
			theme,
			width: picker.layout.width as number,
			viewportRows: picker.viewportRows(),
			layout: picker,
			choose: (lv) => {
				const blocked = modelChangeBlock(ctx);
				if (blocked) {
					notifyModelChangeBlocked(ctx, blocked);
					throw new Error(modelChangeBlockMessage(blocked));
				}
				pi.setThinkingLevel(lv as Parameters<ExtensionAPI["setThinkingLevel"]>[0]);
				lifecycle.requestRender();
			},
			onClose: lifecycle.onClose,
			onDispose: lifecycle.onDispose,
			requestRender: lifecycle.requestRender,
		});
		return { view, layout: picker.layout };
	});
}
