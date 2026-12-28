/**
 * 分层级文件选择弹窗 + Alt+O 快捷键。
 *
 * 懒加载与资源生命周期：
 *   - 未打开时不扫描目录、不开子进程/文件监听/定时器、不缓存目录树，只保留入口函数引用；
 *   - 每次触发才通过 `ctx.ui.custom` 创建实例并只异步读取当前一层目录（`readdir withFileTypes`）；
 *   - `dispose()`（宿主正常关闭或会话重置都会调用）作废在途请求、清空条目与选中状态。
 *
 * 交互：
 *   - 单击目录或文件只选中；双击目录或按 Enter 进入目录，双击文件插入输入区；[插入所选] 插入文件或目录路径；
 *   - 顶部搜索框始终接收键盘输入实时过滤当前目录条目，方向键移动高亮，Esc/Ctrl+C 关闭；
 *   - 其余按钮（上一级 / 插入所选 / 关闭 / 上下翻页）全部支持纯鼠标点击，滚轮滚动列表。
 */

import { readdir, stat } from "node:fs/promises";
import nativePath, { dirname, join } from "node:path";
import {
	matchesKey,
	truncateToWidth,
	visibleWidth,
	type Component,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { stripAnsi } from "./ansi.ts";
import { shortenHome } from "./path-text.ts";
import { createPickerLayout, padInner, pickerFrame, tailByWidth } from "./picker-layout.ts";
import {
	PickerFilterCache,
	PickerListState,
	backspacePickerQuery,
	buildPickerSearchRow,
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
import { INVERSE_OFF, INVERSE_ON, PALETTE_ACCENT, PALETTE_MUTED, RESET_FG, sgr } from "./theme.ts";

/** 最短双击间隔由宿主合成 clickCount 判定；本组件无自设定时器。 */

export interface FileEntryItem {
	name: string;
	/** 绝对路径。 */
	path: string;
	kind: "dir" | "file" | "up";
}

export function sortDirEntries(items: readonly FileEntryItem[]): FileEntryItem[] {
	const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
	return [...items].sort((a, b) => {
		if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
		return collator.compare(a.name, b.name);
	});
}

/** 盘符候选根路径：Windows 为 A:\\–Z:\\；非 Windows 退化为根目录 `/`（跨平台兜底）。 */
export function driveRootCandidates(platform: string = process.platform): string[] {
	if (platform === "win32") {
		return Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}:\\`);
	}
	return ["/"];
}

/**
 * 异步探测实际存在的盘符目录（纯异步 fs.promises.stat，不拉子进程、不开定时器）；
 * 仅在用户点击 [盘符] 时调用，结果由调用方按请求序号做并发丢弃。
 */
export async function detectDriveRoots(): Promise<string[]> {
	const candidates = driveRootCandidates(process.platform);
	const checks = await Promise.all(candidates.map(async (root) => {
		try {
			const st = await stat(root);
			return st.isDirectory() ? root : undefined;
		} catch {
			return undefined;
		}
	}));
	return checks.filter((r): r is string => r !== undefined);
}

export function filterDirEntries(items: readonly FileEntryItem[], query: string): FileEntryItem[] {
	// macOS 常返回分解形式的文件名。只规范化比较键；实际插入的路径保留文件系统原文。
	const q = query.trim().normalize("NFC").toLowerCase();
	if (!q) return [...items];
	return items.filter((item) => item.name.normalize("NFC").toLowerCase().includes(q));
}

/** 相对 cwd 的路径（斜杠统一为正斜杠），含空白/引号时加双引号；末尾附一个空格方便继续输入。 */
export function formatFileInsertText(absPath: string, cwd: string, isDir = false, path = nativePath): string {
	const from = path.resolve(cwd);
	const to = path.resolve(absPath);
	// win32.relative 在同服务器的不同 UNC 共享间可能给出越过共享根的 ../..。
	const crossRoot = path.sep === "\\" && path.parse(from).root.toLowerCase() !== path.parse(to).root.toLowerCase();
	const rel = crossRoot ? to : path.relative(from, to);
	let raw = rel ? rel.split(path.sep).join("/") : ".";
	if (isDir && !raw.endsWith("/")) raw = `${raw}/`;
	const text = /[\s"]/u.test(raw) ? `"${raw.replace(/"/gu, '\\"')}"` : raw;
	return `${text} `;
}

/** POSIX 文件名允许换行和 ESC；不要把它们原样交给终端或括号粘贴协议。 */
function displayPath(value: string): string {
	return value.replace(/[\x00-\x1f\x7f-\x9f]/gu, (ch) => "\\x" + ch.charCodeAt(0).toString(16).padStart(2, "0"));
}

function entryLabel(item: FileEntryItem): string {
	const name = displayPath(item.name);
	return item.kind === "dir" && !name.endsWith("/") && !/^[a-z]:\\$/iu.test(name) ? name + "/" : name;
}

export type PickerButtonAction = "drives" | "insert" | "close";

export type PickerHit =
	| { kind: "entry"; index: number }
	| { kind: "button"; action: PickerButtonAction }
	| { kind: "none" };

export interface PickerGeometry extends PickerHitGeometry {
	buttonRanges: ReadonlyArray<{ action: PickerButtonAction; start: number; end: number }>;
}

export interface PickerLayoutInput {
	width: number;
	viewportRows: number;
	availableHeight?: number;
	currentDir: string;
	query: string;
	items: readonly FileEntryItem[];
	activeIndex: number;
	scrollOffset: number;
	busy: boolean;
	selectedName?: string;
	statusMessage?: string;
	border: (text: string) => string;
}

/** 纯函数拼出弹窗全部行与精确命中几何；组件 render 与 handleMouse 共用，不漂移。 */
export function buildPickerLayout(opts: PickerLayoutInput): { lines: string[]; geometry: PickerGeometry } {
	const width = Math.max(1, Math.trunc(opts.width) || 1);
	const narrow = width <= 2;
	const frame = pickerFrame("选择文件", width, opts.border);
	const innerWidth = narrow ? width : frame.innerWidth;
	const wrap = narrow
		? (inner: string): string => padInner(inner, width)
		: frame.wrap;
	const vRows = Math.max(1, Math.trunc(opts.viewportRows) || 1);

	const dirPrefixPlain = "当前[位置]：";
	const posStartOuter = 1 + visibleWidth("当前");
	const posRange = { start: posStartOuter, end: posStartOuter + visibleWidth("[位置]") };
	const shortDir = displayPath(shortenHome(opts.currentDir));
	const dirAvail = Math.max(4, innerWidth - visibleWidth(dirPrefixPlain) - 1);
	const dirShown = visibleWidth(shortDir) > dirAvail ? `…${tailByWidth(shortDir, dirAvail - 1)}` : shortDir;
	const dirPrefixStyled = `${sgr(PALETTE_MUTED)}当前${RESET_FG}${sgr(PALETTE_ACCENT)}[位置]${RESET_FG}${sgr(PALETTE_MUTED)}：${RESET_FG}`;
	const dirLine = wrap(padInner(`${dirPrefixStyled}${stripAnsi(dirShown)}`, innerWidth));
	const searchLine = buildPickerSearchRow(opts.query, innerWidth, wrap);
	const listLines: string[] = [];
	const start = Math.max(0, Math.trunc(opts.scrollOffset) || 0);
	for (let i = 0; i < vRows; i += 1) {
		const idx = start + i;
		const item = opts.items[idx];
		let inner = " ";
		if (item) {
			const compactLabel = innerWidth <= 2;
			const label = item.kind === "up"
				? "..(返回上一层)"
				: compactLabel
					? entryLabel(item)
					: (item.kind === "dir" ? "▸ " : "  ") + entryLabel(item);
			inner = padInner(label, innerWidth);
			if (idx === opts.activeIndex) {
				inner = `${INVERSE_ON}${inner}${INVERSE_OFF}`;
			}
		} else {
			inner = padInner(" ", innerWidth);
		}
		listLines.push(wrap(inner));
	}

	const statusText = opts.busy
		? "读取目录中…"
		: opts.statusMessage
			? displayPath(opts.statusMessage)
			: opts.selectedName
				? `已选：${displayPath(opts.selectedName)}`
				: "";
	const total = opts.items.length;
	const rangeText = opts.busy || total === 0
		? ""
		: total <= vRows
			? `共 ${total} 项`
			: `${start + 1}–${Math.min(total, start + vRows)}/${total}`;
	const rangeW = visibleWidth(rangeText);
	const statusBudget = Math.max(1, innerWidth - (rangeW > 0 ? rangeW + 1 : 0));
	const statusFit = statusText ? truncateToWidth(`${sgr(PALETTE_MUTED)}${statusText}${RESET_FG}`, statusBudget, "…") : "";
	const gapWidth = Math.max(1, innerWidth - visibleWidth(statusFit) - rangeW);
	const rangeColored = rangeW > 0 ? `${sgr(PALETTE_MUTED)}${rangeText}${RESET_FG}` : "";
	const statusLine = wrap(padInner(`${statusFit}${" ".repeat(gapWidth)}${rangeColored}`, innerWidth));

	// 左右两端对齐：左侧关闭；右侧紧贴右框线插入。只画能完整放下的文案：
	// 常规宽度保留完整提示，放不下逐级退到短版或省略按钮，绝不让省略号仍可点击。
	const footerCandidates: ReadonlyArray<readonly [string, string | undefined]> = [
		["关闭(ESC)", "插入所选(ENTER)"],
		["关闭(ESC)", "插入"],
		["关闭", "插入"],
		["关闭", undefined],
	];
	let closeLabel: string | undefined;
	let insertLabel: string | undefined;
	for (const [candidateClose, candidateInsert] of footerCandidates) {
		const closeW = visibleWidth(candidateClose);
		if (closeW > innerWidth) continue;
		if (candidateInsert !== undefined) {
			const insertW = visibleWidth(candidateInsert);
			if (closeW + 1 + insertW > innerWidth) continue;
		}
		closeLabel = candidateClose;
		insertLabel = candidateInsert;
		break;
	}
	const computedButtonRanges: Array<{ action: PickerButtonAction; start: number; end: number }> = [];
	let footerInner = "";
	if (closeLabel !== undefined) {
		const closeW = visibleWidth(closeLabel);
		computedButtonRanges.push({ action: "close", start: 1, end: 1 + closeW });
		footerInner = `${sgr(PALETTE_ACCENT)}${closeLabel}${RESET_FG}`;
		if (insertLabel !== undefined) {
			const insertW = visibleWidth(insertLabel);
			const insertStartInner = innerWidth - insertW;
			const gapCols = Math.max(1, insertStartInner - closeW);
			computedButtonRanges.push({ action: "insert", start: 1 + insertStartInner, end: 1 + innerWidth });
			footerInner += `${" ".repeat(gapCols)}${sgr(PALETTE_ACCENT)}${insertLabel}${RESET_FG}`;
		}
	}
	const buttonsLine = wrap(padInner(footerInner, innerWidth));

	const panel = composePickerPanel([
		{ role: "top", rows: [frame.top] },
		{ role: "header", rows: [dirLine, searchLine] },
		{ role: "list", rows: listLines },
		{ role: "status", rows: [statusLine] },
		{ role: "footer", rows: [buttonsLine] },
		{ role: "bottom", rows: [frame.bottom] },
	], opts.availableHeight);
	const headerRow = panel.firstRow.header;
	const positionVisible = headerRow !== undefined && innerWidth >= visibleWidth("当前[位置]：");
	const positionRow = positionVisible ? headerRow : -1;
	const positionRange = positionVisible ? posRange : { start: 0, end: 0 };
	const buttonRanges = panel.footerRow >= 0 ? computedButtonRanges : [];

	return {
		lines: panel.lines,
		geometry: {
			width,
			innerWidth,
			height: panel.height,
			viewportRows: panel.listRows,
			scrollOffset: start,
			totalItems: opts.items.length,
			listStart: panel.listStart,
			footerRow: panel.footerRow,
			positionRow,
			positionRange,
			buttonRanges,
		},
	};
}

export function hitTestPicker(x: number, y: number, geom: PickerGeometry): PickerHit {
	const zone = resolvePickerHit(x, y, geom);
	if (zone.kind === "position") return { kind: "button", action: "drives" };
	if (zone.kind === "list") return { kind: "entry", index: zone.index };
	if (zone.kind === "footer") {
		for (const btn of geom.buttonRanges) {
			if (x >= btn.start && x < btn.end) return { kind: "button", action: btn.action };
		}
	}
	return { kind: "none" };
}

interface PickerComponentOptions extends PickerViewLayoutOptions {
	cwd: string;
	theme: Theme;
	onInsert: (text: string) => void;
	onClose: () => void;
	requestRender: () => void;
	/** 测试/自定义可注入的盘符探测函数；默认走 detectDriveRoots（仅点 [盘符] 时调用）。 */
	discoverDrives?: () => Promise<string[]>;
	onDispose?: () => void;
}

export class FilePickerView implements Component {
	private readonly cwd: string;
	private readonly theme: Theme;
	private readonly preferredW: number;
	private readonly fixedVRows: number;
	private readonly layout?: PickerViewLayoutOptions["layout"];
	private readonly onInsert: (text: string) => void;
	private readonly onClose: () => void;
	private readonly requestRender: () => void;
	private readonly discoverDrives: () => Promise<string[]>;
	private readonly onDisposeHook?: () => void;
	private readonly list = new PickerListState();
	private readonly filterCache = new PickerFilterCache<FileEntryItem[], FileEntryItem[]>();
	private readonly cache = new WidthKeyCache();

	private currentDir: string;
	private inDrivesView = false;
	private previousDir = "";
	private query = "";
	private entries: FileEntryItem[] = [];
	private busy = true;
	private statusMessage: string | undefined;
	private geometry: PickerGeometry;
	private requestSeq = 0;
	private disposed = false;
	private suppressedMultiClickRow = -1;

	constructor(opts: PickerComponentOptions) {
		this.cwd = opts.cwd;
		this.theme = opts.theme;
		this.preferredW = opts.width;
		this.fixedVRows = opts.viewportRows;
		this.layout = opts.layout;
		this.onInsert = opts.onInsert;
		this.onClose = opts.onClose;
		this.requestRender = opts.requestRender;
		this.discoverDrives = opts.discoverDrives ?? detectDriveRoots;
		this.onDisposeHook = opts.onDispose;
		this.currentDir = opts.cwd;
		const initialViewport = resolvePickerViewport(this.layout, this.fixedVRows);
		this.geometry = buildPickerLayout({
			width: this.preferredW,
			viewportRows: initialViewport.effectiveRows,
			...(initialViewport.availableHeight !== undefined ? { availableHeight: initialViewport.availableHeight } : {}),
			currentDir: opts.cwd,
			query: "",
			items: [],
			activeIndex: 1,
			scrollOffset: 0,
			busy: true,
			border: (text) => text,
		}).geometry;
		// 懒加载：只有组件真正创建（弹窗打开）才开始读取当前一层目录。
		this.loadDirectory(opts.cwd);
	}

	preferredWidth(): number {
		return this.preferredW;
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
		this.requestSeq += 1; // 让在途 readdir 的迟到回调直接丢弃
		this.entries = [];
		this.query = "";
		this.currentDir = "";
		this.previousDir = "";
		this.filterCache.clear();
		this.inDrivesView = this.busy = false;
		this.list.reset();
		this.statusMessage = undefined;
		this.suppressedMultiClickRow = -1;
		this.invalidate();
		try { this.onDisposeHook?.(); } catch { /* ignore */ }
	}

	/** 列表项 = 首行固定的 ..(返回上一层) + 过滤后的当前层条目（盘符视图同理，首行返回之前目录）。 */
	private displayItems(): FileEntryItem[] {
		const backTarget = this.inDrivesView ? (this.previousDir || this.cwd) : this.currentDir;
		const key = `${this.inDrivesView ? "drives" : "dir"}\u0000${this.currentDir}\u0000${backTarget}\u0000${this.query}`;
		return this.filterCache.get(this.entries, key, () => {
			const up: FileEntryItem = { name: "..", path: backTarget, kind: "up" };
			return [up, ...filterDirEntries(this.entries, this.query)];
		});
	}

	private loadDirectory(dir: string): void {
		if (this.disposed) return;
		const seq = ++this.requestSeq;
		this.inDrivesView = false;
		this.currentDir = dir;
		this.query = "";
		this.list.activeIndex = 1;
		this.list.scrollOffset = 0;
		this.busy = true;
		this.statusMessage = undefined;
		this.entries = [];
		this.filterCache.clear();
		this.invalidate();
		void readdir(dir, { withFileTypes: true })
			.then((dirents) => {
				if (this.disposed || seq !== this.requestSeq) return;
				const items: FileEntryItem[] = [];
				for (const d of dirents) {
					if (d.name === ".git") continue;
					const kind = d.isDirectory() ? "dir" : "file";
					items.push({ name: d.name, path: join(dir, d.name), kind });
				}
				this.entries = sortDirEntries(items);
				this.invalidate();
			})
			.catch((err: unknown) => {
				if (this.disposed || seq !== this.requestSeq) return;
				this.entries = [];
				this.statusMessage = `无法读取目录：${err instanceof Error ? err.message : String(err)}`;
				this.invalidate();
			})
			.finally(() => {
				if (this.disposed || seq !== this.requestSeq) return;
				this.busy = false;
				this.clampActive();
				this.invalidate();
				this.requestRender();
			});
	}

	/** 异步数据未返回时列表只有占位 `..`；数据返回前不把它当成可选项/选中项。 */
	private isLoadingPlaceholder(): boolean {
		return this.busy && this.entries.length === 0;
	}

	private clampActive(): void {
		if (this.isLoadingPlaceholder()) {
			// 保留 index 1 作为「首个真实条目」意图；数据回来后 clamp 自然落到首个真实匹配项。
			this.list.activeIndex = 1;
			this.list.scrollOffset = 0;
			return;
		}
		const vis = this.displayItems();
		this.list.clamp(vis.length, this.effectiveViewportRows());
	}

	private activeItem(): FileEntryItem | undefined {
		const item = this.displayItems()[this.list.activeIndex];
		return item && item.kind !== "up" ? item : undefined;
	}

	private insertAndClose(item: FileEntryItem): void {
		if (this.disposed) return;
		const text = formatFileInsertText(item.path, this.cwd, item.kind === "dir");
		if (displayPath(text) !== text) {
			this.statusMessage = "路径含控制字符，无法安全插入";
			this.invalidate();
			this.requestRender();
			return;
		}
		this.dispose();
		try {
			this.onInsert(text);
		} finally {
			this.onClose();
		}
	}

	close(): void {
		if (this.disposed) return;
		this.dispose();
		this.onClose();
	}

	private activateEntry(index: number, doubleClick: boolean): void {
		const item = this.displayItems()[index];
		if (!item) return;
		// 首行 ..(返回上一层)：单击、双击或 Enter 都返回上一层（盘符视图则返回之前目录）。
		if (item.kind === "up") {
			if (this.isLoadingPlaceholder()) return;
			this.list.activeIndex = index;
			this.invalidate();
			if (this.inDrivesView) {
				this.loadDirectory(this.previousDir || this.cwd);
			} else {
				const parent = dirname(this.currentDir);
				if (parent && parent !== this.currentDir) this.loadDirectory(parent);
			}
			return;
		}
		// 盘符视图里单击盘符立即切换到该盘根目录。
		if (this.inDrivesView) {
			this.loadDirectory(item.path);
			return;
		}
		// 正常目录视图：单击目录或文件都只选中高亮；双击目录才进入、双击文件才插入（Enter 同双击）。
		this.list.setActive(index, this.displayItems().length, this.effectiveViewportRows());
		this.invalidate();
		if (!doubleClick) {
			this.requestRender();
			return;
		}
		if (item.kind === "dir") this.loadDirectory(item.path);
		else this.insertAndClose(item);
	}

	private moveActive(delta: number): void {
		if (this.isLoadingPlaceholder()) return;
		const vis = this.displayItems();
		if (vis.length === 0) return;
		this.list.move(delta, vis.length, this.effectiveViewportRows());
		this.invalidate();
		this.requestRender();
	}

	/** 切换盘符列表视图；再点一次返回之前所在目录。 */
	private toggleDrivesView(): void {
		if (this.disposed) return;
		if (this.inDrivesView) {
			this.loadDirectory(this.previousDir || this.cwd);
			return;
		}
		this.previousDir = this.currentDir;
		this.inDrivesView = true;
		const seq = ++this.requestSeq;
		this.query = "";
		this.list.activeIndex = 1;
		this.list.scrollOffset = 0;
		this.busy = true;
		this.statusMessage = undefined;
		this.entries = [];
		this.filterCache.clear();
		this.invalidate();
		void this.discoverDrives()
			.then((roots) => {
				if (this.disposed || seq !== this.requestSeq || !this.inDrivesView) return;
				this.entries = roots.map((root) => ({ name: root, path: root, kind: "dir" as const }));
				this.invalidate();
			})
			.catch(() => {
				if (this.disposed || seq !== this.requestSeq) return;
				this.entries = [];
				this.statusMessage = "无法枚举盘符";
				this.invalidate();
			})
			.finally(() => {
				if (this.disposed || seq !== this.requestSeq) return;
				this.busy = false;
				this.clampActive();
				this.invalidate();
				this.requestRender();
			});
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (this.disposed) return undefined;
		return handlePickerListMouse(event, {
			onWheel: (direction) => {
				this.moveActive(direction);
			},
			onClick: (clickEvent) => {
				const clickCount = clickEvent.clickCount ?? 1;
				if (this.suppressedMultiClickRow >= 0) {
					const suppressedRow = this.suppressedMultiClickRow;
					this.suppressedMultiClickRow = -1;
					if (clickCount >= 2 && clickEvent.y === suppressedRow) return;
				}
				const hit = hitTestPicker(clickEvent.x, clickEvent.y, this.geometry);
				if (hit.kind === "entry") {
					const beforeSeq = this.requestSeq;
					this.activateEntry(hit.index, clickCount >= 2);
					if (clickCount < 2 && this.requestSeq !== beforeSeq) {
						this.suppressedMultiClickRow = clickEvent.y;
					}
				} else if (hit.kind === "button") {
					if (hit.action === "drives") {
						this.toggleDrivesView();
					} else if (hit.action === "insert") {
						const target = this.activeItem();
						if (target) this.insertAndClose(target);
					} else if (hit.action === "close") {
						this.close();
					}
				}
			},
		});
	}

	handleInput(data: string): void {
		if (this.disposed) return;
		this.suppressedMultiClickRow = -1;
		if (isPickerCloseKey(data, ["alt+o"])) {
			this.close();
			return;
		}
		const rows = this.effectiveViewportRows();
		if (handlePickerNavigationKey(data, {
			viewportRows: rows,
			allowPage: true,
			onMove: (delta) => this.moveActive(delta),
			onEnter: () => {
				const item = this.displayItems()[this.list.activeIndex];
				if (item) this.activateEntry(this.list.activeIndex, true);
			},
		})) return;
		if (matchesKey(data, "backspace")) {
			if (this.query) {
				this.query = backspacePickerQuery(this.query);
				this.list.activeIndex = 1; // 过滤变化默认高亮第一个真实匹配项（无匹配时 clamp 到首行 ..）
				this.list.scrollOffset = 0;
				this.clampActive();
				this.invalidate();
				this.requestRender();
			}
			return;
		}
		// 可打印字符 / 粘贴文本进顶部过滤框（支持直接打字过滤）。
		const text = decodePickerSearchText(data, "file");
		if (text === undefined) return;
		this.query += text;
		this.list.activeIndex = 1; // 打字过滤后直接按 Enter 插入首个匹配项，而不是误触首行 ..
		this.list.scrollOffset = 0;
		this.clampActive();
		this.invalidate();
		this.requestRender();
	}

	render(width: number): string[] {
		const w = this.widthFor(width);
		const viewport = this.viewportForLayout();
		const rows = viewport.effectiveRows;
		const items = this.displayItems();
		this.list.clamp(items.length, rows, true);
		const selected = this.activeItem();
		const key = [
			this.list.activeIndex,
			this.list.scrollOffset,
			rows,
			viewport.availableHeight ?? "n",
		].join("|");
		return this.cache.get(w, key, () => {
			const built = buildPickerLayout({
				width: w,
				viewportRows: rows,
				...(viewport.availableHeight !== undefined ? { availableHeight: viewport.availableHeight } : {}),
				currentDir: this.inDrivesView ? "盘符列表" : this.currentDir,
				query: this.query,
				items,
				activeIndex: this.list.activeIndex,
				scrollOffset: this.list.scrollOffset,
				busy: this.busy,
				...(selected ? { selectedName: entryLabel(selected) } : {}),
				...(this.statusMessage ? { statusMessage: this.statusMessage } : {}),
				border: (text) => this.theme.fg("muted", text),
			});
			this.geometry = built.geometry;
			return built.lines;
		});
	}
}

/** 只在真正打开时创建视图、读目录。 */
export async function openFilePicker(ctx: ExtensionContext): Promise<void> {
	await togglePicker(ctx, "file", (options) => {
		const { theme, size, lifecycle } = options;
		const picker = createPickerLayout({ kind: "file", size });
		const view = new FilePickerView({
			cwd: ctx.cwd || ctx.sessionManager?.getCwd?.() || process.cwd(),
			theme,
			width: picker.layout.width as number,
			viewportRows: picker.viewportRows(),
			layout: picker,
			onClose: lifecycle.onClose,
			onDispose: lifecycle.onDispose,
			requestRender: lifecycle.requestRender,
			onInsert: (text) => ctx.ui.pasteToEditor(text),
		});
		return { view, layout: picker.layout };
	});
}

/** 注册 Alt+O 快捷键（不加斜杠命令，不开任何后台任务）。 */
export function setupFilePicker(pi: ExtensionAPI): void {
	pi.registerShortcut("alt+o", {
		description: "打开文件选择弹窗",
		handler: async (ctx) => {
			await openFilePicker(ctx);
		},
	});
}
