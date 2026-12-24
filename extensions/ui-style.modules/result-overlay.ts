/** 工具结果弹窗：共享只读正文、模态输入、滚动与会话生命周期。 */
import {
	Markdown, isKeyRelease, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi,
	type Component, type TUI, type TuiMouseEvent, type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { copyToClipboard, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { ROW_PREFIX_WIDTH, clampScroll, edgePads } from "./panel-chrome.ts";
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
	// on() 在老版本 pi / 单测桩里可能不存在：没有 ui 引用时点击只是不弹窗。
	pi.on?.("session_start", (_event, ctx) => {
		overlayUi = ctx.mode === "tui" && typeof ctx.ui?.custom === "function" ? ctx.ui : undefined;
	});
	pi.on?.("session_shutdown", () => {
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
	private readonly contentWidth: number;
	private readonly cols: number;
	private readonly rows: number;
	private readonly copyText: (text: string) => Promise<unknown>;
	private readonly requestRender: () => void;
	private readonly selector: OverlaySelector;
	private currentBody: readonly string[] = [];
	private lastInner = 80;
	private lastLeftPrefix = ROW_PREFIX_WIDTH;
	private lastBodyStartY = 1;
	private lastVisibleRows = 1;

	private readonly payload: OverlayPayload;
	private readonly theme: Theme;
	private readonly done: () => void;
	private readonly markdown: Markdown;

	constructor(options: {
		payload: OverlayPayload;
		theme: Theme;
		done: () => void;
		cols: number;
		rows: number;
		copyText?: (text: string) => Promise<unknown>;
		requestRender?: () => void;
	}) {
		this.payload = options.payload;
		this.theme = options.theme;
		this.done = options.done;
		this.copyText = options.copyText ?? copyToClipboard;
		this.requestRender = options.requestRender ?? (() => {});
		this.markdown = new Markdown(
			options.payload.body,
			0,
			0,
			markdownThemeFor(options.theme),
			{ color: (text) => fgToken(options.theme, "text", text) },
		);
		this.cols = options.cols;
		this.rows = options.rows;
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
		const maxContent = Math.max(MIN_CONTENT_WIDTH, Math.min(this.cols - 6, MAX_CONTENT_WIDTH));
		this.contentWidth = naturalContentWidth(this.markdown, this.payload.body, maxContent);
	}

	/** 弹窗宽度（含边框与内边距）。 */
	preferredWidth(): number {
		return this.contentWidth + 4;
	}

	/** 弹窗高度（含上下边框）：按实际解析宽度折行后的行数计算，与 render 输出一致。 */
	preferredHeight(): number {
		const totalW = Math.max(1, Math.min(this.preferredWidth(), this.cols - 2));
		return Math.max(1, Math.min(this.rows - 2, this.bodyLines(totalW).length + 2));
	}

	invalidate(): void {
		this.wrappedFor = undefined;
		this.wrapped = [];
		this.selector.reset();
		this.markdown.invalidate();
	}

	private bodyLines(width: number): string[] {
		const contentWidth = Math.max(1, Math.min(this.contentWidth, width - 4));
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
		return Math.max(1, this.rows - 4);
	}

	scrollBy(steps: number): void {
		this.top = Math.max(0, this.top + steps * 3);
		this.selector.reset(false);
	}

	/** 取消进行中的选区并清掉提示（供 Ctrl+C / 关闭路径调用）。 */
	resetSelection(): void {
		this.selector.reset();
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.type === "wheel") {
			const delta = event.wheelDelta ?? 0;
			if (delta !== 0) this.scrollBy(delta > 0 ? 1 : -1);
			return { handled: true, focus: true };
		}
		const res = this.selector.handleMouse(event);
		return res ? { ...res, focus: true } : { handled: true, focus: true };
	}

	handleInput(data: string): void {
		if (isKeyRelease(data)) return;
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
		const theme = this.theme;
		if (width < 5) {
			const maxW = Math.max(1, Math.floor(width));
			const body = this.bodyLines(maxW + 4);
			const maxRows = Math.max(1, this.rows - 2);
			this.top = clampScroll(this.top, body.length, maxRows);
			const out = body
				.slice(this.top, this.top + maxRows)
				.map((line, i) => truncateToWidth(this.selector.highlightRow(line, this.top + i, maxW), maxW, ""));
			this.currentBody = body;
			this.lastInner = maxW;
			this.lastLeftPrefix = 0;
			this.lastBodyStartY = 0;
			this.lastVisibleRows = out.length;
			return out;
		}

		const total = Math.max(1, Math.min(width, this.preferredWidth()));
		const inner = total - 4;
		const border = sgr(PALETTE_MUTED);
		const body = this.bodyLines(total);
		const viewport = Math.min(Math.max(1, body.length), this.viewport());
		const maxTop = Math.max(0, body.length - viewport);
		this.top = Math.max(0, Math.min(this.top, maxTop));

		const titleText = truncateToWidth(this.payload.title, Math.max(0, total - 6), "…");
		const topFill = Math.max(0, total - 5 - visibleWidth(titleText));
		const lines = [`${border}╭─ ${titleText}${border} ${"─".repeat(topFill)}╮${RESET_FG}`];

		body.slice(this.top, this.top + viewport).forEach((line, i) => {
			const text = this.selector.highlightRow(line, this.top + i, inner);
			lines.push(`${border}│${RESET_FG} ${fitToWidth(text, inner)} ${border}│${RESET_FG}`);
		});

		const position =
			body.length > viewport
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

		this.currentBody = body;
		this.lastInner = inner;
		this.lastLeftPrefix = ROW_PREFIX_WIDTH;
		this.lastBodyStartY = 1;
		this.lastVisibleRows = Math.max(0, lines.length - 2);
		return lines;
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

	let overlay: ResultOverlay | undefined;
	let placedBox:
		| { width: number; maxHeight: number; row: number; col: number; height: number }
		| undefined;
	let mouseDragSession = false;
	try {
		await ui.custom(
		(tui: TUI, theme: Theme, _keybindings: unknown, done: (result?: unknown) => void) => {
			const terminal = (tui as unknown as { terminal?: { columns?: number; rows?: number } })
				.terminal;
			const cols = terminal?.columns ?? 80;
			const rows = terminal?.rows ?? 24;

			// 让弹窗成为**最上层且独占键盘**。
			//
			// `ui.onTerminalInput` 在焦点分发与鼠标解码之前运行：
			//   - 滚轮、滚动键、Esc / q → 交给弹窗并消费；
			//   - 弹窗外左键 press → 模态吞掉，不穿透底层；弹窗内鼠标及由此开始的拖出 release
			//     一律放行给 Pi 解码器，再由组件 `capture` 接管弹窗内划选复制。
			let component: ResultOverlay | undefined;
			const close = (): void => {
				mouseDragSession = false;
				component?.resetSelection();
				if (release()) done();
			};
			const handle = (data: string): unknown => {
				if (released) return undefined;
				// 滚轮：滚弹窗（不是 transcript），并消费。
				const wheel = wheelDirection(data);
				if (wheel !== undefined) {
					component?.scrollBy(wheel);
					// 扩展级 input listener 的 consume 不会触发重绘，必须自己请求。
					(tui as unknown as { requestRender?: () => void }).requestRender?.();
					return { consume: true };
				}
				// 鼠标：框内放行给解码器（组件 capture 后拖出框外也继续放行），其余模态吞掉。
				if (isMouseSequence(data)) {
					const seq = parseMouseSeq(data);
					const box = placedBox;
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
				// Ctrl+C 永远放行：就算弹窗开着，用户也要能中断正在跑的 agent。
				if (data === "\x03") {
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
				(tui as unknown as { requestRender?: () => void }).requestRender?.();
				return { consume: true };
			};
			const uiWithInput = ui as unknown as {
				onTerminalInput?: (handler: (data: string) => unknown) => () => void;
			};
			unsubscribe = uiWithInput.onTerminalInput?.(handle);

			component = new ResultOverlay({
				payload, theme, done: close, cols, rows,
				requestRender: () => tui.requestRender(),
			});
			overlay = component;
			// 与宿主 anchor:"center" + margin:1 的布局计算保持一致的外框矩形，供输入拦截判内外。
			const availW = Math.max(1, cols - 2);
			const availH = Math.max(1, rows - 2);
			const width = Math.max(1, Math.min(component.preferredWidth(), availW));
			// maxHeight 恰好等于该宽度下的实际渲染行数，宿主不再二次裁切导致坐标错位。
			const height = component.render(width).length;
			const maxHeight = Math.max(1, Math.min(height, availH));
			const row = Math.max(1, Math.min(1 + Math.floor((availH - height) / 2), rows - 1 - height));
			const col = Math.max(1, Math.min(1 + Math.floor((availW - width) / 2), cols - 1 - width));
			placedBox = { width, maxHeight, row, col, height };
			return component;
		},
		{
			overlay: true,
			// 尺寸按内容自动算：宽度取最长一行（夹在 28~100 列），高度按内容行数。
			overlayOptions: () => ({
				width: placedBox?.width ?? MIN_CONTENT_WIDTH + 4,
				maxHeight: placedBox?.maxHeight ?? 24,
				anchor: "center",
				margin: 1,
			}),
		},
	);
	} catch (error) {
		// factory 之后宿主仍可能拒绝挂载，此时守卫和输入监听都归还。
		release();
		throw error;
	}
}
