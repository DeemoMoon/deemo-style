/**
 * 十七、子代理结果弹窗（点击已完成的子代理块 → 只显示"返回给主 agent 的结论"）
 *
 * 为什么单独做：
 *   - 折叠态的块只显示结论头 4 行，长结论要展开（Ctrl+O）连带过程一起看，
 *     对"我只想看它到底回了什么"这件事太重；
 *   - 运行中的块本身在不断重建（每帧），点击留给 pi 的"展开/收起"；
 *     **完成后**点击某个子代理，弹一个只含结论的只读窗口更直接。
 *
 * 结论按 **markdown 渲染**（与 pi 渲染助手消息同一套 token）：子代理的结论基本
 * 都是 md（列表、代码块、粗体），原样输出会看到一堆 `**` 和 ``` 符号。
 *
 * 拦截方式：pi 的 `MouseRegion.handleMouse` 会**先把事件转发给子组件**
 * （`dispatchMouseEvent(child, event)`），子组件返回结果就用子组件的。所以视图实现
 * `handleMouse` 即可在 pi 的"点击展开"之前拿到点击；返回 `{ handled: true }` 阻止冒泡。
 *
 * `ctx.ui` 只能在事件里拿到，所以 `captureOverlayUi()` 在 session_start 时存一份。
 */

import {
	Markdown,
	isKeyRelease,
	matchesKey,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
	type Component,
	type MarkdownTheme,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { highlightCode, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { BOLD_OFF, BOLD_ON, cleanText, DIM_GRAY, ICON_CLOCK, MUTED, RESET_FG } from "./core.ts";
import {
	ICON_SUBAGENT,
	childFirstTextOutput,
	failureText,
	statusMark,
	statusMarkText,
} from "./subagent-data.ts";
import type { SubagentChildLike } from "./subagent-data.ts";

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
/**
 * 是否已经有结果弹窗打开。
 *
 * 双击/连点会重复请求打开，弹几个窗口就得多按几次 Esc；这里直接忽略第二次。
 */
let overlayOpen = false;

/** 在 session_start 里调用，保存 ui 引用（session_shutdown 清掉）。 */
export function captureOverlayUi(pi: ExtensionAPI): void {
	// on() 在老版本 pi / 单测桩里可能不存在：没有 ui 引用时点击只是不弹窗。
	pi.on?.("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		overlayUi = ctx.ui;
	});
	pi.on?.("session_shutdown", () => {
		overlayUi = undefined;
		// pi 的 resetExtensionUI 移除 overlay 时不会调用 done()；不在这里复位，
		// 下一次会话里点击子代理会永远打不开弹窗。
		overlayOpen = false;
	});
}

/** 供测试注入/检查（生产由 captureOverlayUi 在 session_start 设置）。 */
export function setOverlayUiForTest(ui: ExtensionContext["ui"] | undefined): void {
	overlayUi = ui;
	// 顺手复位"是否已有弹窗"的守卫：测试之间不应互相影响。
	overlayOpen = false;
}

/**
 * 弹窗里显示的结论 = **最后一条 assistant 消息里的最后一个 text 块**。
 *
 * 与 `childFirstTextOutput()` 的差别要留意：那个函数为了跟 pi 的 `getFinalOutput()`
 * 对齐，取的是最后一条 assistant 消息里的**第一个** text；一条消息里往往是
 * 「先说明一下 → 调工具 → 结论」，取第一个就会把过程当前言显示出来。
 * 弹窗的用途就是"只看结果"，所以这里取**最后一个** text，没有就继续往前找。
 */
export function childLastTextOutput(child: SubagentChildLike): string {
	for (let i = child.messages.length - 1; i >= 0; i--) {
		const message = child.messages[i];
		if (message?.role !== "assistant") continue;
		const content = message.content ?? [];
		for (let j = content.length - 1; j >= 0; j--) {
			const part = content[j];
			if (part?.type === "text" && typeof part.text === "string" && part.text.trim()) {
				return part.text.trim();
			}
		}
	}
	return childFirstTextOutput(child.messages).trim() || "(无输出)";
}

/** 标题行：`\uF4BE 名称 · ⏱ 耗时 · ✓`（状态标记复用块标题那一套，颜色一致）。 */
export function childResultTitle(child: SubagentChildLike, elapsed?: string): string {
	const timer = elapsed === undefined ? "" : `${MUTED} · ${ICON_CLOCK} ${elapsed}${RESET_FG}`;
	return (
		`${ICON_SUBAGENT} ${BOLD_ON}${child.agent}${BOLD_OFF}${timer}` +
		statusMarkText(statusMark([child], false))
	);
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

/** `theme.fg` 的可选调用版（单测桩里可能没有这个方法）。 */
function fgToken(theme: Theme, token: string, text: string): string {
	const fg = theme.fg as unknown as ((token: string, text: string) => string) | undefined;
	return typeof fg === "function" ? (fg.call(theme, token, text) ?? text) : text;
}

/**
 * 用弹窗自己那份 pi Theme 拼出 MarkdownTheme。
 *
 * 不用全局的 `getMarkdownTheme()`：那个依赖模块级 `theme` 变量（未 init 时会抛），
 * 而这里已经拿到了 Theme 实例。token 名与 pi 的助手消息渲染完全一致
 * （mdHeading/mdCode/mdListBullet…），所以弹窗里的 markdown 观感与正文一致。
 * 单测桩 theme 只有 `fg`，其余方法可能缺失 —— 一律走可选调用。
 */
function markdownThemeFor(theme: Theme): MarkdownTheme {
	const color = (token: string, text: string): string => fgToken(theme, token, text);
	const style = (name: "bold" | "italic" | "underline" | "strikethrough", text: string): string => {
		const fn = theme[name] as unknown as ((text: string) => string) | undefined;
		return typeof fn === "function" ? (fn.call(theme, text) ?? text) : text;
	};
	return {
		heading: (text) => color("mdHeading", text),
		link: (text) => color("mdLink", text),
		linkUrl: (text) => color("mdLinkUrl", text),
		code: (text) => color("mdCode", text),
		codeBlock: (text) => color("mdCodeBlock", text),
		codeBlockBorder: (text) => color("mdCodeBlockBorder", text),
		quote: (text) => color("mdQuote", text),
		quoteBorder: (text) => color("mdQuoteBorder", text),
		hr: (text) => color("mdHr", text),
		listBullet: (text) => color("mdListBullet", text),
		bold: (text) => style("bold", text),
		italic: (text) => style("italic", text),
		underline: (text) => style("underline", text),
		strikethrough: (text) => style("strikethrough", text),
		// 代码块语法高亮沿用 pi 的实现；测试环境里全局主题可能没 init，
		// 抛错就退回无色原文（宁可没高亮，也不要整个弹窗炸掉）。
		highlightCode: (code, lang) => {
			try {
				const lines = highlightCode(code, lang);
				if (Array.isArray(lines) && lines.length > 0) return lines;
			} catch {
				// 落到下面
			}
			return code.split("\n");
		},
	};
}

/**
 * 只读结果弹窗。
 *
 * 视觉与其它 overlay 保持一致（圆角边框、标题、底部提示），内容按宽度折行，
 * 支持 ↑↓ / PgUp PgDn / j k / g G 滚动，Esc / q 关闭。
 */
export class ChildResultOverlay implements Component {
	private top = 0;
	/** 折行后的正文（宽度变化时重算）。 */
	private wrappedFor?: number;
	private wrapped: string[] = [];
	/** 内容宽度（不含边框/内边距），由最长行决定并夹在 [MIN_CONTENT, maxContent]。 */
	private readonly contentWidth: number;
	private readonly cols: number;
	private readonly rows: number;

	// 注意：不用 TS 的"参数属性"写法（`private readonly x` 直接写在参数里）——
	// 那是**不可擦除语法**，pi 用 jiti / node --test 的 type-stripping 跑不了。
	private readonly payload: OverlayPayload;
	private readonly theme: Theme;
	private readonly done: () => void;
	/** 结论的 markdown 渲染器（自己带宽度缓存，宽度变了重渲染即可）。 */
	private readonly markdown: Markdown;

	constructor(options: {
		payload: OverlayPayload;
		theme: Theme;
		done: () => void;
		cols: number;
		rows: number;
	}) {
		this.payload = options.payload;
		this.theme = options.theme;
		this.done = options.done;
		this.markdown = new Markdown(
			options.payload.body,
			0,
			0,
			markdownThemeFor(options.theme),
			{ color: (text) => fgToken(options.theme, "text", text) },
		);
		this.cols = options.cols;
		this.rows = options.rows;
		// 自动宽度：先按**渲染后**的最长行决定（不能用原文，否则 `**`/``` 这类
		// 语法符号会撑宽，而缩进又把代码行挤出去），再夹到 [MIN, 终端上限]。
		const maxContent = Math.max(MIN_CONTENT_WIDTH, Math.min(this.cols - 6, MAX_CONTENT_WIDTH));
		this.contentWidth = naturalContentWidth(this.markdown, this.payload.body, maxContent);
	}

	/** 弹窗宽度（含边框与内边距）。 */
	preferredWidth(): number {
		return this.contentWidth + 4;
	}

	/** 弹窗高度（含上下边框）：内容有多少行就多高，最多到终端高度 - 2。 */
	preferredHeight(): number {
		const body = this.bodyLines(this.contentWidth + 4).length;
		return Math.min(this.rows - 2, Math.max(1, body) + 4);
	}

	invalidate(): void {
		this.wrappedFor = undefined;
		this.wrapped = [];
		this.markdown.invalidate();
	}

	/**
	 * 正文行：交给 Markdown 组件渲染（标题/列表/代码块/粗体都排好版），已缓存。
	 *
	 * Markdown 自己会按宽度缓存，但"内容宽度"是弹窗算出来的，宽度一变就必须
	 * 重新 render —— 而且它输出的是**补齐到宽度**的行（尾部空格），这里只管
	 * 截断兜底，不必再去尾（外层 padRight 会处理）。
	 */
	private bodyLines(width: number): string[] {
		const contentWidth = Math.max(1, Math.min(this.contentWidth, width - 4));
		if (this.wrappedFor === contentWidth) return this.wrapped;
		let out: string[];
		try {
			out = this.markdown.render(contentWidth).map((line) => truncateToWidth(line, contentWidth, ""));
		} catch {
			// markdown 解析异常时退回原文折行：弹窗宁可朴素，也不能打不开。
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

	/** 可见正文行数：内容有多少显示多少，超过终端高度才滚动。 */
	private viewport(): number {
		return Math.max(1, this.rows - 4);
	}

	/** 滚轮滚动（一次滚 3 行）。 */
	scrollBy(steps: number): void {
		this.top = Math.max(0, this.top + steps * 3);
	}

	/**
	 * fullscreen 下 pi-tui 会把鼠标/滚轮先派给 overlay 组件；只在
	 * onTerminalInput 里处理的话，全屏模式滚轮会被 alt-screen 先吃掉。
	 */
	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.type === "wheel") {
			const delta = event.wheelDelta ?? 0;
			if (delta !== 0) this.scrollBy(delta > 0 ? 1 : -1);
			return { handled: true, focus: true };
		}
		if (event.type === "click" || event.type === "press") {
			return { handled: true, focus: true };
		}
		return undefined;
	}

	handleInput(data: string): void {
		if (isKeyRelease(data)) return;
		if (isCloseKey(data)) {
			this.done();
			return;
		}
		const page = Math.max(1, this.viewport() - 1);
		if (matchesKey(data, "up") || data === "k") this.top = Math.max(0, this.top - 1);
		else if (matchesKey(data, "down") || data === "j") this.top += 1;
		else if (matchesKey(data, "pageup")) this.top = Math.max(0, this.top - page);
		else if (matchesKey(data, "pagedown")) this.top += page;
		else if (data === "g") this.top = 0;
		else if (data === "G") this.top = Number.MAX_SAFE_INTEGER;
	}

	render(width: number): string[] {
		const theme = this.theme;
		// 极窄终端下连边框都放不下：退化成无边框正文，保证绝不输出超宽行。
		if (width < 5) {
			const maxWidth = Math.max(1, width);
			return this.bodyLines(maxWidth + 4).map((line) => truncateToWidth(line, maxWidth, ""));
		}
		const total = Math.max(1, Math.min(width, this.preferredWidth()));
		const inner = total - 4;
		const border = DIM_GRAY;
		const body = this.bodyLines(total);
		// 高度自适应：内容多少就多高（上限 rows-2，超出则滚动）。
		const viewport = Math.min(Math.max(1, body.length), this.viewport());
		const maxTop = Math.max(0, body.length - viewport);
		this.top = Math.max(0, Math.min(this.top, maxTop));

		const titleText = truncateToWidth(this.payload.title, Math.max(0, total - 6), "…");
		// "╭─ " = 3 列、标题后还有一个空格、末尾 "╮" = 1 列 → 填充 = total - 5 - 标题宽
		const topFill = Math.max(0, total - 5 - visibleWidth(titleText));
		const lines = [`${border}╭─ ${titleText}${border} ${"─".repeat(topFill)}╮${RESET_FG}`];

		for (const line of body.slice(this.top, this.top + viewport)) {
			lines.push(`${border}│${RESET_FG} ${padRight(line, inner)} ${border}│${RESET_FG}`);
		}

		const position =
			body.length > viewport
				? `  ${this.top + 1}-${Math.min(body.length, this.top + viewport)}/${body.length}`
				: "";
		const hint = truncateToWidth(
			`${theme.fg("muted", `↑↓ 滚动 · Esc 关闭${position}`)}`,
			Math.max(0, total - 5),
			"…",
		);
		const bottomFill = Math.max(0, total - 5 - visibleWidth(hint));
		lines.push(`${border}╰─ ${hint}${border} ${"─".repeat(bottomFill)}╯${RESET_FG}`);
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
export function wheelDirection(data: string): number | undefined {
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

/** 把一行补到指定宽度（弹窗正文已由 wrapTextWithAnsi 保证不超宽）。 */
function padRight(line: string, width: number): string {
	const current = visibleWidth(line);
	return current >= width ? truncateToWidth(line, width, "") : line + " ".repeat(width - current);
}

/** 打开某个子代理的结果弹窗（没有 ui 引用时静默忽略）。 */
export async function showChildResultOverlay(
	child: SubagentChildLike,
	elapsed?: string,
): Promise<void> {
	const ui = overlayUi;
	if (!ui || overlayOpen) return;
	overlayOpen = true;
	const payload: OverlayPayload = {
		title: childResultTitle(child, elapsed),
		// 失败/中止时显示错误证据（与块里的失败信息一致），不要只显示空结论。
		body: cleanText(failureText(child) ?? childLastTextOutput(child)),
	};

	let overlay: ChildResultOverlay | undefined;
	try {
		await ui.custom(
		(tui: TUI, theme: Theme, _keybindings: unknown, done: () => void) => {
			const terminal = (tui as unknown as { terminal?: { columns?: number; rows?: number } })
				.terminal;
			const cols = terminal?.columns ?? 80;
			const rows = terminal?.rows ?? 24;

			// 让弹窗成为**最上层且独占键盘**。
			//
			// 只依赖组件自身的 handleInput 是不够的：overlay 的焦点会被鼠标事件抢走，
			// 于是"鼠标不在窗口上时按 Esc 没反应"。这里挂一个**扩展级终端输入监听**
			// （`ui.onTerminalInput`，在焦点分发之前跑），行为：
			//   - 鼠标序列原样放行（否则 pi 收不到点击/滚轮）；
			//   - Esc / q → 关闭并消费；
			//   - 滚动键 → 交给弹窗滚动并消费；
			//   - 其余按键 → 直接消费（模态：不要漏进输入框）。
			let unsubscribe: (() => void) | undefined;
			let closed = false;
			let component: ChildResultOverlay | undefined;
			const close = (): void => {
				if (closed) return;
				closed = true;
				unsubscribe?.();
				unsubscribe = undefined;
				overlayOpen = false;
				done();
			};
			const handle = (data: string): unknown => {
				if (closed) return undefined;
				// 滚轮：滚弹窗（不是 transcript），并消费。
				const wheel = wheelDirection(data);
				if (wheel !== undefined) {
					component?.scrollBy(wheel);
					// 扩展级 input listener 的 consume 不会触发重绘，必须自己请求。
					(tui as unknown as { requestRender?: () => void }).requestRender?.();
					return { consume: true };
				}
				// 其它鼠标事件（点击/拖拽）：模态吞掉，别让下面 react。
				if (isMouseSequence(data)) return { consume: true };
				// 鼠标序列的残片：放行给 pi 的解码器，别把半个转义序列当按键吃掉。
				if (isMouseFragment(data)) return undefined;
				// Ctrl+C 永远放行：就算弹窗开着，用户也要能中断正在跑的 agent。
				if (data === "\x03") return undefined;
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
			unsubscribe =
				uiWithInput.onTerminalInput?.(handle) ??
				(
					tui as unknown as {
						addInputListener?: (handler: (data: string) => unknown) => () => void;
					}
				).addInputListener?.(handle);

			component = new ChildResultOverlay({ payload, theme, done: close, cols, rows });
			overlay = component;
			return component;
		},
		{
			overlay: true,
			// 尺寸按内容自动算：宽度取最长一行（夹在 28~100 列），高度按内容行数。
			overlayOptions: () => ({
				width: overlay?.preferredWidth() ?? MIN_CONTENT_WIDTH + 4,
				maxHeight: overlay?.preferredHeight() ?? 24,
				anchor: "center",
				margin: 1,
			}),
		},
	);
	} catch (error) {
		// ui.custom 抛错（overlay 不支持 / factory 失败）时释放守卫；
		// 正常关闭由 done() 的 close() 释放。
		overlayOpen = false;
		throw error;
	}
}
