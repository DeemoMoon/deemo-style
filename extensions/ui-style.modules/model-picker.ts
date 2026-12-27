/**
 * 状态栏模型名下弹出的模型选择列表（点击模型名触发，向上弹出贴着模型名）。
 *
 * - 列表口径与 `alt+i` 一致：`scopedModels` + `modelRegistry.getAvailable()` 按 `provider/id` 去重；
 * - 切换走公开 `pi.setModel`（由 `openModelPicker` 注入 `choose`）：成功关窗，失败在底行提示可继续选；
 * - 纯鼠标滚轮移动高亮并滚动视口、单击模型即切换；支持 ↑↓ 与 Enter；再点模型名、点 [关闭] 或按 Esc 关闭；
 * - 只在点击时创建，无任何定时器；关闭时宿主调用 `dispose()` 清空快照。
 */

import {
	matchesKey,
	visibleWidth,
	type Component,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { modelKey, type ModelLike } from "./info-panel-view.ts";
import { highlightColumnRange } from "./text-selection.ts";
import {
	computeModelPopupPosition,
	createPickerLayout,
	padInner,
	pickerFrame,
	type ModelPickerPosition,
} from "./picker-layout.ts";
import {
	PickerFilterCache,
	PickerListState,
	backspacePickerQuery,
	buildPickerSearchRow,
	buildPickerStatusFooter,
	composePickerPanel,
	decodePickerSearchText,
	handlePickerListMouse,
	handlePickerNavigationKey,
	isPickerCloseKey,
	resolvePickerHit,
	resolvePickerViewport,
	type PickerHitGeometry,
	type PickerViewLayoutOptions,
} from "./picker-list.ts";
import { togglePicker } from "./picker-coordinator.ts";
import { WidthKeyCache } from "./tail.ts";
import { PALETTE_BAD, PALETTE_MUTED, PALETTE_OK, RESET_FG, sgr } from "./theme.ts";

export { computeModelPopupPosition };
export type { ModelPickerPosition };

export function mergePickerModels(
	scopedModels: readonly { model: unknown }[] | undefined,
	availableModels: readonly unknown[],
): ModelLike[] {
	const out: ModelLike[] = [];
	const seen = new Set<string>();
	const scoped = (scopedModels ?? []).map((entry) => entry?.model as ModelLike | undefined);
	for (const candidate of [...scoped, ...(availableModels as ModelLike[])]) {
		if (!candidate || typeof candidate.id !== "string" || typeof candidate.provider !== "string") continue;
		const key = modelKey(candidate);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(candidate);
	}
	return out;
}

/** 模型搜索：空格分词，每个词都命中模型 id / provider 子串（不区分大小写）。 */
export function filterPickerModels(models: readonly ModelLike[], query: string): ModelLike[] {
	const tokens = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
	if (tokens.length === 0) return [...models];
	return models.filter((m) => {
		const hay = `${m.id} ${m.provider} ${m.id}(${m.provider})`.toLowerCase();
		return tokens.every((t) => hay.includes(t));
	});
}

export type ModelPickerHit = { kind: "model"; index: number } | { kind: "close" } | { kind: "none" };

export interface ModelPickerGeometry extends PickerHitGeometry {
	closeRange: { start: number; end: number };
}

export interface ModelPickerLayoutInput {
	width: number;
	viewportRows: number;
	availableHeight?: number;
	query: string;
	models: readonly ModelLike[];
	currentKey: string;
	activeIndex: number;
	scrollOffset: number;
	busy: boolean;
	statusMessage?: string;
	isError?: boolean;
	border: (text: string) => string;
}

export function buildModelPickerLayout(opts: ModelPickerLayoutInput): { lines: string[]; geometry: ModelPickerGeometry } {
	const width = Math.max(1, Math.trunc(opts.width) || 1);
	const narrow = width <= 2;
	const frame = pickerFrame("选择模型", width, opts.border);
	const innerWidth = narrow ? width : frame.innerWidth;
	const wrap = narrow
		? (inner: string): string => padInner(inner, width)
		: frame.wrap;
	const vRows = Math.max(1, Math.trunc(opts.viewportRows) || 1);

	// 第 2 行（y=1）：顶部搜索输入框，光标固定跟在输入文本后。
	const searchLine = buildPickerSearchRow(opts.query, innerWidth, wrap);
	const listLines: string[] = [];
	const start = Math.max(0, Math.trunc(opts.scrollOffset) || 0);
	for (let i = 0; i < vRows; i += 1) {
		const idx = start + i;
		const m = opts.models[idx];
		let inner = padInner(" ", innerWidth);
		if (m) {
			const isCurrent = modelKey(m) === opts.currentKey;
			const mark = isCurrent ? `${sgr(PALETTE_OK)}●${RESET_FG} ` : "  ";
			const compactLabel = innerWidth <= 2;
			const labelText = compactLabel ? m.id : `${m.id}(${m.provider})`;
			inner = padInner(compactLabel ? labelText : `${mark}${labelText}`, innerWidth);
			if (idx === opts.activeIndex) inner = highlightColumnRange(inner, 0, innerWidth);
		} else if (i === 0 && opts.models.length === 0) {
			inner = padInner(opts.query.trim() ? " 无匹配模型" : " 无可用模型", innerWidth);
		}
		listLines.push(wrap(inner));
	}

	const posText = opts.models.length > vRows ? `${opts.activeIndex + 1}/${opts.models.length} ` : "";
	const hint = opts.busy ? "切换中…" : (opts.statusMessage ?? "点击切换");
	const statusColored = opts.statusMessage && opts.isError
		? `${sgr(PALETTE_BAD)}${hint}${RESET_FG}`
		: `${sgr(PALETTE_MUTED)}${hint}${RESET_FG}`;
	const statusPrefix = `${statusColored}${posText ? `${sgr(PALETTE_MUTED)}${posText}${RESET_FG}` : ""}`;
	const footer = buildPickerStatusFooter({ innerWidth, wrap, status: statusPrefix });

	const panel = composePickerPanel([
		{ role: "top", rows: [frame.top] },
		{ role: "header", rows: [searchLine] },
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
			totalItems: opts.models.length,
			listStart: panel.listStart,
			footerRow: panel.footerRow,
			positionRow: -1,
			positionRange: { start: 0, end: 0 },
			closeRange,
		},
	};
}

export function hitTestModelPicker(x: number, y: number, geom: ModelPickerGeometry): ModelPickerHit {
	const zone = resolvePickerHit(x, y, geom);
	if (zone.kind === "list") return { kind: "model", index: zone.index };
	if (
		zone.kind === "footer"
		&& x >= geom.closeRange.start
		&& x < geom.closeRange.end
	) {
		return { kind: "close" };
	}
	return { kind: "none" };
}

interface ModelPickerViewOptions extends PickerViewLayoutOptions {
	models: ModelLike[];
	currentKey: string;
	theme: Theme;
	choose: (model: ModelLike) => Promise<boolean>;
	onClose: () => void;
	requestRender: () => void;
	onDispose?: () => void;
}

export class ModelPickerView implements Component {
	private readonly theme: Theme;
	private readonly preferredW: number;
	private readonly fixedVRows: number;
	private readonly layout?: PickerViewLayoutOptions["layout"];
	private readonly choose: (model: ModelLike) => Promise<boolean>;
	private readonly onClose: () => void;
	private readonly requestRender: () => void;
	private readonly onDisposeHook?: () => void;
	private readonly list = new PickerListState();
	private readonly filterCache = new PickerFilterCache<ModelLike[], ModelLike[]>();
	private readonly cache = new WidthKeyCache();

	private allModels: ModelLike[];
	private query = "";
	private readonly currentKey: string;
	private busy = false;
	private statusMessage: string | undefined;
	private isError = false;
	private geometry: ModelPickerGeometry;
	private disposed = false;

	constructor(opts: ModelPickerViewOptions) {
		this.allModels = opts.models;
		this.currentKey = opts.currentKey;
		this.theme = opts.theme;
		this.preferredW = opts.width;
		this.fixedVRows = opts.viewportRows;
		this.layout = opts.layout;
		this.choose = opts.choose;
		this.onClose = opts.onClose;
		this.requestRender = opts.requestRender;
		this.onDisposeHook = opts.onDispose;
		const found = this.allModels.findIndex((m) => modelKey(m) === this.currentKey);
		this.list.activeIndex = found >= 0 ? found : 0;
		this.clampActive();
		const initialViewport = resolvePickerViewport(this.layout, this.fixedVRows);
		this.geometry = buildModelPickerLayout({
			width: this.preferredW,
			viewportRows: initialViewport.effectiveRows,
			...(initialViewport.availableHeight !== undefined ? { availableHeight: initialViewport.availableHeight } : {}),
			query: "",
			models: this.filteredModels(),
			currentKey: this.currentKey,
			activeIndex: this.list.activeIndex,
			scrollOffset: this.list.scrollOffset,
			busy: false,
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
		this.allModels = [];
		this.query = "";
		this.filterCache.clear();
		this.list.reset();
		this.busy = false;
		this.statusMessage = undefined;
		this.isError = false;
		this.invalidate();
		try { this.onDisposeHook?.(); } catch { /* 清理回调异常不阻塞释放 */ }
	}

	private filteredModels(): ModelLike[] {
		return this.filterCache.get(this.allModels, this.query, () => filterPickerModels(this.allModels, this.query));
	}

	private applyQuery(nextQuery: string): void {
		this.query = nextQuery;
		this.list.activeIndex = 0;
		this.list.scrollOffset = 0;
		this.clampActive();
		this.invalidate();
		this.requestRender();
	}

	private clampActive(): void {
		const list = this.filteredModels();
		this.list.clamp(list.length, this.effectiveViewportRows());
	}

	private async chooseIndex(index: number): Promise<void> {
		if (this.disposed || this.busy) return;
		const target = this.filteredModels()[index];
		if (!target) return;
		this.list.setActive(index, this.filteredModels().length, this.effectiveViewportRows());
		if (modelKey(target) === this.currentKey) {
			this.close();
			return;
		}
		this.busy = true;
		this.statusMessage = undefined;
		this.isError = false;
		this.invalidate();
		this.requestRender();
		let ok = false;
		try {
			ok = await this.choose(target);
		} catch {
			ok = false;
		}
		if (this.disposed) return;
		this.busy = false;
		if (ok) {
			this.close();
		} else {
			this.isError = true;
			this.statusMessage = `${target.provider} 未配置凭据，未切换`;
			this.invalidate();
			this.requestRender();
		}
	}

	private moveActive(delta: number): void {
		const list = this.filteredModels();
		this.list.move(delta, list.length, this.effectiveViewportRows());
		this.invalidate();
		this.requestRender();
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
				this.list.move(direction, this.filteredModels().length, this.effectiveViewportRows());
				this.invalidate();
				this.requestRender();
			},
			onClick: (clickEvent) => {
				const hit = hitTestModelPicker(clickEvent.x, clickEvent.y, this.geometry);
				if (hit.kind === "model") void this.chooseIndex(hit.index);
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
		if (this.busy) return;
		if (handlePickerNavigationKey(data, {
			viewportRows: this.effectiveViewportRows(),
			onMove: (delta) => this.moveActive(delta),
			onEnter: () => { void this.chooseIndex(this.list.activeIndex); },
		})) return;
		if (matchesKey(data, "backspace")) {
			if (this.query) this.applyQuery(backspacePickerQuery(this.query));
			return;
		}
		const text = decodePickerSearchText(data, "model");
		if (text) this.applyQuery(this.query + text);
	}

	render(width: number): string[] {
		const w = this.widthFor(width);
		const viewport = this.viewportForLayout();
		const rows = viewport.effectiveRows;
		const models = this.filteredModels();
		this.list.clamp(models.length, rows, true);
		const key = [
			this.list.activeIndex,
			this.list.scrollOffset,
			rows,
			viewport.availableHeight ?? "n",
		].join("|");
		return this.cache.get(w, key, () => {
			const built = buildModelPickerLayout({
				width: w,
				viewportRows: rows,
				...(viewport.availableHeight !== undefined ? { availableHeight: viewport.availableHeight } : {}),
				query: this.query,
				models,
				currentKey: this.currentKey,
				activeIndex: this.list.activeIndex,
				scrollOffset: this.list.scrollOffset,
				busy: this.busy,
				...(this.statusMessage ? { statusMessage: this.statusMessage } : {}),
				isError: this.isError,
				border: (t) => this.theme.fg("muted", t),
			});
			this.geometry = built.geometry;
			return built.lines;
		});
	}
}

export async function openModelPicker(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	anchor: { row: number; col: number },
): Promise<void> {
	await togglePicker(ctx, "model", (options) => {
		const { theme, size, lifecycle } = options;
		let models: ModelLike[] = [];
		try {
			models = mergePickerModels(ctx.scopedModels, ctx.modelRegistry?.getAvailable?.() ?? []);
		} catch {
			// 模型注册表不可用时显示空列表。
		}
		const maxLabel = models.reduce((acc, m) => Math.max(acc, visibleWidth(`${m.id}(${m.provider})`) + 2), 20);
		const preferredWidth = maxLabel + 4;
		const picker = createPickerLayout({
			kind: "model",
			size,
			anchor,
			itemCount: models.length,
			preferredWidth,
		});
		const view = new ModelPickerView({
			models,
			currentKey: modelKey(ctx.model as ModelLike | undefined),
			theme,
			width: picker.layout.width as number,
			viewportRows: picker.viewportRows(),
			layout: picker,
			choose: (m) =>
				lifecycle.runModelChange(() => pi.setModel(m as Parameters<ExtensionAPI["setModel"]>[0])),
			onClose: lifecycle.onClose,
			onDispose: lifecycle.onDispose,
			requestRender: lifecycle.requestRender,
		});
		return { view, layout: picker.layout };
	});
}
