/** 工具结果弹窗：共享只读正文、模态输入、滚动与会话生命周期。 */
import {
	Markdown, isKeyRelease, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi,
	type Component, type OverlayBounds, type TUI, type TuiMouseEvent, type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { copyToClipboard, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
	ROW_PREFIX_WIDTH,
	clampScroll,
	edgePads,
	readTerminalSize,
	type TerminalSize,
} from "./panel-chrome.ts";
import { OverlaySelector } from "./text-selection.ts";
import { PALETTE_MUTED, RESET_FG, sgr } from "./theme.ts";
import { fgToken, markdownThemeFor } from "./markdown-theme.ts";
import { fitToWidth } from "./text.ts";
import { cleanText } from "./ansi.ts";

/** 内容区最小/最大宽度（字符列）。 */
const MIN_CONTENT_WIDTH = 28;
const MAX_CONTENT_WIDTH = 100;

/** 弹窗内容：标题 + 只读结论。 */
interface OverlayPayload {
	/** 标题行（图标 + 名称 + 状态 + 耗时）。 */
	title: string;
	/** 结论正文（已归一化换行）。 */
	body: string;
}

/** `ctx.ui`（`ui.custom` 只能在扩展事件里拿）。 */
let overlayUi: ExtensionContext["ui"] | undefined;
let overlayTui: Pick<TUI, "mode"> | undefined;
/** 同时用作连点守卫和清理句柄，避免旧弹窗释放新弹窗的监听。 */
let releaseActiveOverlay: (() => boolean) | undefined;

/** 在 session_start 里调用，保存 ui 引用（session_shutdown 清掉）。 */
export function captureOverlayUi(pi: ExtensionAPI): void {
	pi.on("session_start", (_event, ctx) => {
		overlayUi = ctx.mode === "tui" && typeof ctx.ui?.custom === "function" ? ctx.ui : undefined;
	});
	pi.on("session_shutdown", () => {
		// Pi 重置扩展 UI 时不一定会调用 done()。
		releaseActiveOverlay?.();
		overlayUi = undefined;
		overlayTui = undefined;
	});
}

/** 复用既有 widget/footer 工厂提供的公开 TUI 引用。mode 随宿主切换，不读私有字段。 */
export function observeResultOverlayTui(tui: Pick<TUI, "mode">): void {
	overlayTui = tui;
}

/** 供测试注入/检查。 */
export function setOverlayUiForTest(
	ui: ExtensionContext["ui"] | undefined,
	tui: Pick<TUI, "mode"> | undefined = ui ? { mode: "fullscreen" } : undefined,
): void {
	releaseActiveOverlay?.();
	overlayUi = ui;
	overlayTui = tui;
}

/** regular 模式不分发鼠标事件；拿不到 TUI 时也不显示鼠标专用入口。 */
export function canOpenResultOverlay(): boolean {
	return overlayUi !== undefined && overlayTui?.mode === "fullscreen";
}

/** 结果弹窗是否正在阻止下层点击（只读，不触发订阅或改动状态）。 */
export function isResultOverlayActive(): boolean {
	return releaseActiveOverlay !== undefined;
}

/**
 * 内容自然宽度 = 按上限宽度渲染一遍后，最长一行的可见宽度（去掉补齐的空格）。
 *
 * 之所以要渲染一遍：mardown 会**去掉**语法符号（`**粗体**` → `粗体`），也会**加**缩进
 * （代码块每行 +2）。用原文长度算出来的盒子要么留白过多，要么把代码行切掉。
 * 渲染抛错时退回原文宽度。
 */
function naturalContentWidth(markdown: Markdown, body: string, maxContent: number): number {
	try {
		let widest = 0;
		for (const line of markdown.render(maxContent)) {
			widest = Math.max(widest, visibleWidth(cleanText(line).trimEnd()));
		}
		// 再夹一次下限：短结论（"已修复"这种）不能弹出一个 12 列的小盒子。
		if (widest > 0) return Math.max(MIN_CONTENT_WIDTH, Math.min(widest, maxContent));
	} catch {
		// 落到原文宽度
	}
	const raw = body
		.split("\n")
		.reduce((max, line) => Math.max(max, visibleWidth(line)), 0);
	return Math.max(MIN_CONTENT_WIDTH, Math.min(raw, maxContent));
}

/**
 * 只读结果弹窗。
 *
 * 视觉与其它 overlay 保持一致（圆角边框、标题、底部提示），内容按宽度折行，
 * 支持 ↑↓ / PgUp PgDn / j k / g G 滚动，Esc / q 关闭。
 */
export class ResultOverlay implements Component {
	private top = 0;
	private wrappedFor?: number;
	private wrapped: string[] = [];
	private readonly size: () => TerminalSize;
	private contentWidthCache: { maxContent: number; width: number } | undefined;
	private readonly copyText: (text: string) => Promise<unknown>;
	private readonly requestRender: () => void;
	private readonly selector: OverlaySelector;
	private currentBody: readonly string[] = [];
	private lastInner = 80;
	private lastLeftPrefix = ROW_PREFIX_WIDTH;
	private lastBodyStartY = 1;
	private lastVisibleRows = 1;
	private lastBordered = true;
	private disposed = false;

	private readonly payload: OverlayPayload;
	private readonly theme: Theme;
	private readonly done: () => void;
	private readonly onDispose?: () => void;
	private readonly markdown: Markdown;

	constructor(options: {
		payload: OverlayPayload;
		theme: Theme;
		done: () => void;
		cols: number;
		rows: number;
		size?: () => TerminalSize;
		copyText?: (text: string) => Promise<unknown>;
		requestRender?: () => void;
		onDispose?: () => void;
	}) {
		this.payload = options.payload;
		this.theme = options.theme;
		this.done = options.done;
		this.onDispose = options.onDispose;
		this.copyText = options.copyText ?? copyToClipboard;
		this.requestRender = options.requestRender ?? (() => {});
		this.markdown = new Markdown(
			options.payload.body,
			0,
			0,
			markdownThemeFor(options.theme),
			{ color: (text) => fgToken(options.theme, "text", text) },
		);
		const staticSize: TerminalSize = { cols: options.cols, rows: options.rows };
		this.size = options.size ?? (() => staticSize);
		this.selector = new OverlaySelector({
			lines: () => this.currentBody,
			innerWidth: () => this.lastInner,
			leftPrefix: () => this.lastLeftPrefix,
			bodyStartY: () => this.lastBodyStartY,
			top: () => this.top,
			setTop: (top) => { this.top = top; },
			viewportRows: () => this.lastVisibleRows,
			copyText: this.copyText,
			requestRender: this.requestRender,
		});
	}

	private preferredContentWidth(): number {
		const { cols } = this.size();
		const maxContent = Math.max(MIN_CONTENT_WIDTH, Math.min(cols - 6, MAX_CONTENT_WIDTH));
		if (this.contentWidthCache?.maxContent === maxContent) return this.contentWidthCache.width;
		const width = naturalContentWidth(this.markdown, this.payload.body, maxContent);
		this.contentWidthCache = { maxContent, width };
		return width;
	}

	/** 弹窗宽度（含边框与内边距）。 */
	preferredWidth(): number {
		return this.preferredContentWidth() + 4;
	}

	private boxWidthFor(cols: number): number {
		return Math.max(1, Math.min(this.preferredWidth(), Math.max(1, cols - 2)));
	}

	/** 宿主布局使用的实时盒宽（含边框，已按终端列数夹取）。 */
	boxWidth(): number {
		const { cols } = this.size();
		return this.boxWidthFor(cols);
	}

	private measure(width: number): {
		cols: number;
		rows: number;
		total: number;
		bordered: boolean;
		body: string[];
		visible: number;
		height: number;
	} {
		const { cols, rows } = this.size();
		const maxW = Math.max(1, cols - 2);
		const requested = Number.isFinite(width) ? Math.max(1, Math.trunc(width)) : maxW;
		const total = Math.max(1, Math.min(requested, this.preferredWidth(), maxW));
		if (total < 5) {
			const body = this.bodyLines(total + 4);
			const capacity = Math.max(1, rows - 2);
			const visible = Math.min(body.length, capacity);
			return { cols, rows, total, bordered: false, body, visible, height: visible };
		}
		const body = this.bodyLines(total);
		const capacity = Math.max(0, rows - 4);
		const visible = Math.min(body.length, capacity);
		const height = rows <= 3 ? 1 : Math.min(Math.max(1, rows - 2), visible + 2);
		return { cols, rows, total, bordered: true, body, visible, height };
	}

	/** 与宿主 anchor:"center" + margin:1 一致的当前外框矩形（供输入命中回退）。 */
	getBounds(): OverlayBounds {
		const { cols, rows } = this.size();
		const width = Math.max(1, Math.min(this.boxWidthFor(cols), cols));
		const height = Math.max(1, Math.min(this.measure(width).height, rows));
		const row = Math.max(0, Math.min(Math.floor((rows - height) / 2), Math.max(0, rows - height)));
		const col = Math.max(0, Math.min(Math.floor((cols - width) / 2), Math.max(0, cols - width)));
		return { row, col, width, height };
	}

	/** 实时盒高（含上下边框，与 render 输出行数一致）；供 overlayOptions.maxHeight 与测试读取。 */
	preferredHeight(): number {
		const { cols } = this.size();
		return Math.max(1, this.measure(this.boxWidthFor(cols)).height);
	}

	invalidate(): void {
		this.wrappedFor = undefined;
		this.wrapped = [];
		this.contentWidthCache = undefined;
		this.selector.reset();
		this.markdown.invalidate();
	}

	private bodyLines(width: number): string[] {
		const contentWidth = Math.max(1, Math.min(this.preferredContentWidth(), width - 4));
		if (this.wrappedFor === contentWidth) return this.wrapped;
		let out: string[];
		try {
			out = this.markdown.render(contentWidth).map((line) => truncateToWidth(line, contentWidth, ""));
		} catch {
			out = [];
			for (const line of this.payload.body.split("\n")) {
				if (line === "") {
					out.push("");
					continue;
				}
				out.push(...wrapTextWithAnsi(fgToken(this.theme, "text", line), contentWidth));
			}
		}
		this.wrappedFor = contentWidth;
		this.wrapped = out;
		return out;
	}

	private viewport(): number {
		const { rows } = this.size();
		if (!this.lastBordered) return Math.max(1, Math.min(Math.max(1, this.currentBody.length), Math.max(1, rows - 2)));
		if (rows <= 4) return Math.max(1, Math.min(Math.max(1, this.currentBody.length), 1));
		return Math.max(1, rows - 4);
	}

	scrollBy(steps: number): void {
		if (this.disposed) return;
		this.top = Math.max(0, this.top + steps * 3);
		this.selector.reset(false);
	}

	/** 取消进行中的选区并清掉提示（供 Ctrl+C / 关闭路径调用）。 */
	resetSelection(): void {
		this.selector.reset();
	}

	/** 宿主重置/卸载时清理选区并释放外部句柄（幂等）。 */
	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.selector.reset();
		this.onDispose?.();
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (this.disposed) return undefined;
		if (event.type === "wheel") {
			const delta = event.wheelDelta ?? 0;
			if (delta !== 0) this.scrollBy(delta > 0 ? 1 : -1);
			return { handled: true, focus: true };
		}
		const res = this.selector.handleMouse(event);
		return res ? { ...res, focus: true } : { handled: true, focus: true };
	}

	handleInput(data: string): void {
		if (this.disposed || isKeyRelease(data)) return;
		this.selector.reset();
		if (isCloseKey(data)) {
			this.done();
			return;
		}
		const page = Math.max(1, this.viewport() - 1);
		if (matchesKey(data, "up") || data === "k") this.top = Math.max(0, this.top - 1);
		else if (matchesKey(data, "down") || data === "j") this.top += 1;
		else if (matchesKey(data, "pageup" as never)) this.top = Math.max(0, this.top - page);
		else if (matchesKey(data, "pagedown" as never)) this.top += page;
		else if (data === "g") this.top = 0;
		else if (data === "G") this.top = Number.MAX_SAFE_INTEGER;
	}

	render(width: number): string[] {
		if (this.disposed) return [];
		const theme = this.theme;
		const m = this.measure(width);
		const total = m.total;
		this.lastBordered = m.bordered;

		if (!m.bordered) {
			const maxW = total;
			const body = m.body;
			const maxRows = Math.max(1, m.rows - 2);
			const visible = Math.min(body.length, maxRows);
			this.top = clampScroll(this.top, body.length, Math.max(1, visible));
			const out = body
				.slice(this.top, this.top + visible)
				.map((line, i) => truncateToWidth(this.selector.highlightRow(line, this.top + i, maxW), maxW, ""));
			this.currentBody = body;
			this.lastInner = maxW;
			this.lastLeftPrefix = 0;
			this.lastBodyStartY = 0;
			this.lastVisibleRows = out.length;
			return out;
		}

		const inner = total - 4;
		const border = sgr(PALETTE_MUTED);
		const body = m.body;
		const viewport = m.rows > 3 ? m.visible : 0;
		this.top = clampScroll(this.top, body.length, Math.max(1, viewport));

		const titleText = truncateToWidth(this.payload.title, Math.max(0, total - 6), "…");
		const topFill = Math.max(0, total - 5 - visibleWidth(titleText));
		const lines = [`${border}╭─ ${titleText}${border} ${"─".repeat(topFill)}╮${RESET_FG}`];

		body.slice(this.top, this.top + viewport).forEach((line, i) => {
			const text = this.selector.highlightRow(line, this.top + i, inner);
			lines.push(`${border}│${RESET_FG} ${fitToWidth(text, inner)} ${border}│${RESET_FG}`);
		});

		const position =
			viewport > 0 && body.length > viewport
				? `  ${this.top + 1}-${Math.min(body.length, this.top + viewport)}/${body.length}`
				: "";
		const notice = this.selector.notice;
		const hintText = notice ? `${notice.text} · Esc 关闭` : `↑↓ 滚动 · Esc 关闭${position}`;
		const hintColor = notice
			? theme.fg(notice.ok ? "success" : "error", hintText)
			: theme.fg("muted", hintText);
		const hint = truncateToWidth(hintColor, Math.max(0, total - 4), "…");
		const { left: leftFill, right: rightFill } = edgePads(total, visibleWidth(hint));
		lines.push(`${border}╰${"─".repeat(leftFill)} ${hint} ${"─".repeat(rightFill)}╯${RESET_FG}`);

		const capped = m.height === 1 ? lines.slice(0, 1) : lines;
		this.currentBody = body;
		this.lastInner = inner;
		this.lastLeftPrefix = ROW_PREFIX_WIDTH;
		this.lastBodyStartY = 1;
		this.lastVisibleRows = Math.max(0, capped.length - (m.height === 1 ? 1 : 2));
		return capped;
	}
}

/** 终端鼠标序列（SGR：`ESC [ < b ; x ; y M/m`）。 */
const SGR_MOUSE = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/;
/** X10 编码的鼠标事件：ESC [ M + 3 个字节（可能是控制字符，故用 [\s\S]）。 */
const X10_MOUSE = /^\x1b\[M[\s\S]{3}$/;

function isMouseSequence(data: string): boolean {
	return SGR_MOUSE.test(data) || X10_MOUSE.test(data);
}

/** 解析 SGR / X10 鼠标序列的屏幕坐标（0 起）、是否为拖动位移、是否为松开。 */
function parseMouseSeq(data: string): { x: number; y: number; motion: boolean; release: boolean } | undefined {
	const sgrMatch = SGR_MOUSE.exec(data);
	if (sgrMatch) {
		const button = Number(sgrMatch[1]);
		const release = sgrMatch[4] === "m";
		return {
			x: Number(sgrMatch[2]) - 1,
			y: Number(sgrMatch[3]) - 1,
			motion: !release && (button & 32) !== 0 && (button & 64) === 0,
			release,
		};
	}
	if (X10_MOUSE.test(data)) {
		const cb = data.charCodeAt(3) - 32;
		const release = (cb & 3) === 3;
		return {
			x: data.charCodeAt(4) - 32 - 1,
			y: data.charCodeAt(5) - 32 - 1,
			motion: !release && (cb & 32) !== 0 && (cb & 64) === 0,
			release,
		};
	}
	return undefined;
}

/**
 * 以鼠标序列开头、但还没收完（转义序列被分块投递）。
 *
 * 不能当「其它按键」消费掉：`\x1b[<64;10` 这样的残片被吃后，pi 自己的解码
 * 器就永远拼不出这次点击/滚轮，表现为偶发的「滚不动」。
 */
function isMouseFragment(data: string): boolean {
	if (!data.startsWith("\x1b[<") && !data.startsWith("\x1b[M")) return false;
	return !isMouseSequence(data);
}

/** 滚轮方向：-1 向上、+1 向下；不是滚轮返回 undefined。 */
function wheelDirection(data: string): number | undefined {
	const match = SGR_MOUSE.exec(data);
	if (!match) return undefined;
	const button = Number(match[1]);
	// 64 = 滚轮上、65 = 滚轮下；带修饰键时是 64/65 的位或（4/8/16）。
	const base = button & ~(4 | 8 | 16);
	if (base === 64) return -1;
	if (base === 65) return 1;
	return undefined;
}

/** 关闭键：Esc（含 CSI 变体）/ q / Q。 */
function isCloseKey(data: string): boolean {
	return matchesKey(data, "escape") || data === "q" || data === "Q";
}

/** 打开只读结果。多次点击在同一个弹窗关闭前只打开一次。 */
export async function showResultOverlay(payload: OverlayPayload): Promise<void> {
	const ui = overlayUi;
	if (!ui || releaseActiveOverlay) return;
	let unsubscribe: (() => void) | undefined;
	let released = false;
	const release = (): boolean => {
		if (released) return false;
		released = true;
		if (releaseActiveOverlay === release) releaseActiveOverlay = undefined;
		unsubscribe?.();
		unsubscribe = undefined;
		return true;
	};
	releaseActiveOverlay = release;

	let component: ResultOverlay | undefined;
	let readBounds: (() => OverlayBounds | undefined) | undefined;
	let mouseDragSession = false;
	try {
		await ui.custom(
		(tui: TUI, theme: Theme, _keybindings: unknown, done: (result?: unknown) => void) => {
			const initial = readTerminalSize(tui);

			// 弹窗独占键盘：`ui.onTerminalInput` 仅对送达 listener 的键盘/鼠标序列分流，
			// 不是所有鼠标的唯一防线（Pi 1.12 fullscreen 会先把鼠标分发给组件）：
			//   - 滚轮、滚动键、Esc / q → 交给弹窗并消费；
			//   - 弹窗外左键 press → 消费；弹窗内鼠标及由此开始的拖出 release
			//     一律放行给 Pi 解码器，再由组件 `capture` 接管弹窗内划选复制。
			// 底层保护来自输入框、状态栏与信息条入口的 isResultOverlayActive() guard。
			const close = (): void => {
				mouseDragSession = false;
				component?.resetSelection();
				if (release()) done();
			};
			const handle = (data: string) => {
				if (released) return undefined;
				// 滚轮：滚弹窗（不是 transcript），并消费。
				const wheel = wheelDirection(data);
				if (wheel !== undefined) {
					component?.scrollBy(wheel);
					// 扩展级 input listener 的 consume 不会触发重绘，必须自己请求。
					tui.requestRender();
					return { consume: true };
				}
				// 鼠标：优先用宿主 onHandle 的实时外框；没有时退回组件按当前终端算出的同源外框。
				if (isMouseSequence(data)) {
					const seq = parseMouseSeq(data);
					const box = readBounds?.() ?? component?.getBounds();
					if (!seq || !box) return { consume: true };
					const inBox =
						seq.x >= box.col && seq.x < box.col + box.width &&
						seq.y >= box.row && seq.y < box.row + box.height;
					if (seq.motion || seq.release) {
						const allow = mouseDragSession || inBox;
						if (seq.release) mouseDragSession = false;
						return allow ? undefined : { consume: true };
					}
					mouseDragSession = inBox;
					return inBox ? undefined : { consume: true };
				}
				// 鼠标序列的残片：放行给 pi 的解码器，别把半个转义序列当按键吃掉。
				if (isMouseFragment(data)) return undefined;
				// Ctrl+C 永远放行（matchesKey 含 CSI-u）：弹窗开着也要能中断正在跑的 agent。
				if (matchesKey(data, "ctrl+c")) {
					mouseDragSession = false;
					component?.resetSelection();
					return undefined;
				}
				if (isKeyRelease(data)) return { consume: true };
				if (isCloseKey(data)) {
					close();
					return { consume: true };
				}
				component?.handleInput(data);
				tui.requestRender();
				return { consume: true };
			};
			component = new ResultOverlay({
				payload, theme, done: close, cols: initial.cols, rows: initial.rows,
				size: () => readTerminalSize(tui),
				requestRender: () => tui.requestRender(),
				onDispose: () => {
					mouseDragSession = false;
					release();
				},
			});
			unsubscribe = ui.onTerminalInput(handle);
			return component;
		},
		{
			overlay: true,
			// 尺寸随宿主实时重读 getter：宽度取内容宽度并夹在终端内，高度等于当前实际渲染行数。
			overlayOptions: () => ({
				get width(): number { return component?.boxWidth() ?? MIN_CONTENT_WIDTH + 4; },
				get maxHeight(): number { return component?.preferredHeight() ?? 24; },
				anchor: "center",
				margin: 1,
			}),
			onHandle: (handle) => { readBounds = () => handle.getBounds?.(); },
		},
	);
	} finally {
		// 挂载失败、宿主关闭或重置都幂等归还守卫与输入监听。
		release();
	}
}
