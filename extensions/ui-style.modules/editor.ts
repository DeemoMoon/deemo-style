/**
 * 九、圆角输入框 + 最左侧常驻输入符号 + 工作中呼吸文案
 */

import {
	decodePrintableKey,
	matchesKey,
	visibleWidth,
	type EditorTheme,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import type {
	ExtensionAPI,
	ExtensionContext,
	KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import * as Pi from "@earendil-works/pi-coding-agent";
import { copyToClipboard } from "@earendil-works/pi-coding-agent";
import { keyText } from "@earendil-works/pi-coding-agent";
import {
	BOLD_OFF,
	BOLD_ON,
	BREATH_PURPLE_RGB,
	BREATH_YELLOW_RGB,
	mixRgb,
	PALETTE_ACCENT,
	PALETTE_MUTED,
	PALETTE_TOOL_CORE,
	perCharGradient,
	RESET_FG,
	sgr,
	userColorFor,
} from "./theme.ts";
import { cosWave } from "./text.ts";
import { isResultOverlayActive } from "./result-overlay.ts";
import { BREATH_PERIOD_MS, subscribeAnimationTick, WORKING_INTERVAL_MS } from "./motion.ts";
import {
	compactionLabel,
	getActiveCompactionReason,
} from "./compaction-state.ts";
import {
	patchPrototypeSlots,
	prototypeOriginal,
	unpatchPrototypeSlots,
} from "./prototype-patch.ts";
import { withPrototypePatch } from "./lifecycle.ts";
import { thinkingBorderRgb } from "./levels.ts";
import {
	applyEditorSelectionEdit,
	editorAutocompleteHeight,
	editorCursorPos,
	editorLines,
	editorPasteSpans,
	editorScrollOffset,
	editorVisibleLineCount,
	editorVisualRows,
	exitEditorHistoryBrowsing,
	loaderPrototype,
	selectListTheme,
	setEditorCursorPos,
	setEditorScrollOffset,
	themePaletteAppearance,
	type PiLoaderRuntime,
} from "./pi-host.ts";
import { highlightColumnRange } from "./text-selection.ts";

/**
 * 输入框内左边距：输入符号占 1 列 + 其后 1 个空格，因此符号本身落在
 * BLOCK_INDENT_WIDTH 列（与信息条 / 状态栏 / 工具面板同列）。
 */
const PROMPT_GLYPH_WIDTH = 1;
const PROMPT_WIDTH = PROMPT_GLYPH_WIDTH + 1;

/** 圆角框左右边框各占的列数（render 加框与 handleMouse 坐标回换算共用）。 */
const BORDER_INSET = 1;

/**
 * 转圈符号：月相 8 帧一轮（🌕🌖🌗🌘🌑🌒🌓🌔）。
 *
 * 月相本身就是一轮“旋转”，比点阵盲文更贴话题；emoji 在终端里占 2 列，
 * pi-tui 的 visibleWidth 也算 2 列，所以边框宽度不会错位（已用
 * visibleWidth 逐帧验证）；且不再为帧着色（emoji 自带颜色，SGR 会破坏它）。
 */
const WORKING_FRAMES = ["🌕", "🌖", "🌗", "🌘", "🌑", "🌒", "🌓", "🌔"];

/** 工作文案（无省略号：省略号会和后面的月相/计时挤在一起）。 */
const WORKING_TEXT = "工作中";

/**
 * 滚动呼吸：亮黄 ↔ 暗紫，左侧往右滚一段再滚回来（三角波往返）。
 *
 * 每个字符按“自己的横向位置 + 当前相位”取正弦值，在两种颜色之间插值，
 * 所以整行是一条会横移的渐变带；同一个周期里每个字符都会亮黄→暗紫→亮黄
 * 走一遍，这就是“呼吸”的观感。纯前景色，无背景色，宽度不变。
 *
 * 采样节拍与周期都在 `motion.ts`：节拍 `ANIMATION_TICK_MS`、周期 `BREATH_PERIOD_MS`。
 */

/** 整行跨度上的色带数：0.5 = 行首与行尾恰好是两极，看着最像“滚”。 */
const BREATH_TURNS = 0.5;

/** 三角波：0 → 1 → 0（左右往返）。 */
function breathRoll(elapsedMs: number): number {
	const phase = ((elapsedMs % BREATH_PERIOD_MS) + BREATH_PERIOD_MS) / BREATH_PERIOD_MS % 1;
	return phase < 0.5 ? phase * 2 : (1 - phase) * 2;
}

/**
 * 工作中文案：亮黄 ↔ 暗紫 左右滚动的呼吸换色（逐字符着色）。
 *
 * 输入框上方的普通生成、分支摘要与三种压缩状态共用这一配色；块标题另按类别取色。
 */
export function workingMessage(elapsedMs: number, text = WORKING_TEXT): string {
	const chars = Array.from(text);
	const roll = breathRoll(elapsedMs);
	const span = Math.max(1, chars.length - 1);
	const from = BREATH_YELLOW_RGB;
	const to = BREATH_PURPLE_RGB;
	const body = perCharGradient(chars, (index) => {
		const phase = roll + (index / span) * BREATH_TURNS;
		return sgr(mixRgb(from, to, cosWave(phase)));
	});
	return `${BOLD_ON}${body}${BOLD_OFF}${RESET_FG}`;
}

/**
 * pi 的元事件指示器（分支摘要 / 上下文压缩 / 自动重试）文案都是英文硬编码：
 *   - `BranchSummaryStatusIndicator`：`Summarizing branch... (esc to cancel)`
 *   - `CompactionStatusIndicator`：`Compacting context... (esc to cancel)`
 *   - `RetryStatusIndicator`：`Retrying (1/3) in 2s... (esc to cancel)`
 * 这些类都**没有从包里导出**，改不到实例。
 *
 * 所以补丁打在它们的基类 `Loader.prototype.updateDisplay` 上，只对
 * `kind` 命中的实例生效——文案换成我们「工作中」那套**呼吸文字**，spinner 换成
 * 月相、节拍换成 `WORKING_INTERVAL_MS`，与正常生成时完全一致。
 * 这些指示器**不显示时钟/耗时**（压缩耗时另有摘要块在完成后展示）。
 * 普通 Loader 仍保持 Pi 原生样式；自动重试则只保留次数/倒计时语义，改用同一套视觉。
 */
interface LoaderLike extends PiLoaderRuntime {
	__uiStyleStart?: number;
	__uiStylePatched?: boolean;
	__uiStyleRetryLabel?: string;
}

/** 分支摘要时的文案（压缩文案按原因区分，见 compaction-state.ts 的 `compactionLabel`）。 */
export const BRANCH_SUMMARY_TEXT = "摘要生成中";
/** 自动重试/重连状态的统一中文文案前缀。 */
export const RETRY_STATUS_TEXT = "重试中";

/**
 * 从 Pi 当前 Loader 文案中保留重试的动态信息。
 *
 * `RetryStatusIndicator` 没有从 pi 包导出，attempt / maxAttempts / countdown
 * 只会进入 Loader 的私有 `message`。这里仅识别当前稳定文案的可见语义；识别失败
 * 时安全退回固定「重试中」，不把 Pi 的英文实现细节暴露到界面上。
 */
function retryStatusText(loader: LoaderLike): string {
	const nativeMessage = loader.message;
	if (typeof nativeMessage === "string") {
		const match = /^Retrying \((\d+)\/(\d+)\) in (\d+)s\.\.\./.exec(nativeMessage);
		if (match !== null) {
			const [, attempt, maxAttempts, seconds] = match;
			loader.__uiStyleRetryLabel = `${RETRY_STATUS_TEXT} · ${attempt}/${maxAttempts} · ${seconds}s 后重试`;
		}
	}
	return loader.__uiStyleRetryLabel ?? RETRY_STATUS_TEXT;
}

/**
 * 指示器文案。
 *
 * - 分支摘要：固定 `摘要生成中`
 * - 上下文压缩：按共享的 `reason` 区分「压缩上下文中 / 自动压缩中 / 溢出压缩中」
 *   （Loader 补丁拿不到结构化 reason，只能读 summary-blocks 写入的共享状态）
 * - 自动重试：固定「重试中」，并尽力保留 Pi 文案中的次数与倒计时
 */
function statusTextFor(kind: string | undefined, loader?: LoaderLike): string | undefined {
	if (kind === "branchSummary") return BRANCH_SUMMARY_TEXT;
	if (kind === "compaction") return compactionLabel(getActiveCompactionReason(), "running");
	if (kind === "retry" && loader !== undefined) return retryStatusText(loader);
	return undefined;
}

/** 打补丁：摘要、压缩与自动重试的指示器文案/动画统一成「工作中」那套。 */
export function patchSummaryStatusIndicators(): void {
	const proto = loaderPrototype() as LoaderLike;
	if (typeof proto.updateDisplay !== "function") return;
	// 必须用 prototypeOriginal（而不是直读 proto.updateDisplay）：本补丁在 factory 期
	// 与每次 session_start 都会重打，直读会抓到上一次的 patched 闭包，套成 patched2→
	// patched1→原生 的逐层叠加链（每多一次 session_start 多一层）。
	const originalUpdateDisplay = prototypeOriginal(proto, "ui-style:loader-status", "updateDisplay");
	const patched = function (this: LoaderLike): void {
		const text = statusTextFor(this.kind, this);
		if (text !== undefined) {
			if (!this.__uiStylePatched) {
				this.__uiStylePatched = true;
				this.__uiStyleStart = Date.now();
				// 换成工作中的月相与节拍（构造函数里已 start 过一次，这里重启动画）。
				this.frames = [...WORKING_FRAMES];
				this.intervalMs = WORKING_INTERVAL_MS;
				this.restartAnimation?.();
			}
			const elapsed = Date.now() - (this.__uiStyleStart ?? Date.now());
			// 输入框里的指示**只保留月相 + 呼吸文案**（不带时钟/耗时）：这一行紧贴输入框，
			// 数字跳动会干扰打字；耗时由压缩块标题负责展示。
			this.message = `${workingMessage(elapsed, text)} ${sgr(PALETTE_MUTED)}(${keyText("app.interrupt")} 取消)${RESET_FG}`;
		}
		originalUpdateDisplay.call(this);
	};
	patchPrototypeSlots(proto, "ui-style:loader-status", {
		updateDisplay: patched as unknown as () => void,
	});
}

/** 恢复 pi 原来的指示器文案。 */
export function unpatchSummaryStatusIndicators(): void {
	unpatchPrototypeSlots(
		loaderPrototype() as LoaderLike,
		"ui-style:loader-status",
		["updateDisplay"],
	);
}

const LIST_THEME_PREFIX = "ui-style:select-list";

/** pi 主题里命令菜单的选中文字样式（只用到 selectedText 一项）。 */
type SelectListTheme = NonNullable<ReturnType<typeof selectListTheme>>;

/** 当前编辑器使用的 selectList 对象；旧实例切换后立即还原，避免会话内强引用增长。 */
let activeListTheme: SelectListTheme | undefined;

/** 命令菜单选中箭头 → 天青色（可逆：原函数保存在槽位上）。 */
function patchSelectListTheme(selectList: SelectListTheme): void {
	if (typeof selectList.selectedText !== "function") return;
	const original = prototypeOriginal(selectList, LIST_THEME_PREFIX, "selectedText");
	patchPrototypeSlots(selectList, LIST_THEME_PREFIX, {
		selectedText: (text: string): string =>
			text.startsWith("→ ")
				? `${sgr(PALETTE_ACCENT)}→ ${RESET_FG}` + original(text.slice(2))
				: original(text),
	});
	if (activeListTheme !== undefined && activeListTheme !== selectList) {
		unpatchPrototypeSlots(activeListTheme, LIST_THEME_PREFIX, ["selectedText"]);
	}
	activeListTheme = selectList;
}

/** 还原命令菜单的选中箭头颜色（关功能 / 卸载 / 会话结束）。
 *
 * 这个补丁随 `RoundedEditor` 构造才存在（比 session_start 还晚），所以它不走
 * `withPrototypePatch` 的“工厂期打”时序，只在自己的 shutdown 里回滚；
 * session_start 时没有可重打的对象，下一条编辑器的构造就是重打。
 */
function restoreSelectListThemes(): void {
	if (activeListTheme !== undefined) {
		unpatchPrototypeSlots(activeListTheme, LIST_THEME_PREFIX, ["selectedText"]);
		activeListTheme = undefined;
	}
}

const EditorBase = Pi.CustomEditor!;

export interface EditorPoint {
	line: number;
	col: number;
}

/** 把任意锚点/光标顺序排成有序选区范围。 */
export function orderedEditorSelection(a: EditorPoint, b: EditorPoint): { start: EditorPoint; end: EditorPoint } {
	const aFirst = a.line < b.line || (a.line === b.line && a.col <= b.col);
	return aFirst ? { start: a, end: b } : { start: b, end: a };
}

function clampPoint(p: EditorPoint, lines: readonly string[]): EditorPoint {
	const line = Math.max(0, Math.min(lines.length - 1, p.line));
	const text = lines[line] ?? "";
	return { line, col: Math.max(0, Math.min(text.length, p.col)) };
}

/** 按逻辑行切出选中的纯文本（可替换单行切片实现；软折行不乱插换行，跨逻辑行才用 \n）。 */
function sliceSelectionWith(
	lines: readonly string[],
	a: EditorPoint,
	b: EditorPoint,
	sliceLine: (lineText: string, start: number, end: number) => string,
): string {
	if (lines.length === 0) return "";
	const { start, end } = orderedEditorSelection(clampPoint(a, lines), clampPoint(b, lines));
	if (start.line === end.line) {
		return sliceLine(lines[start.line] ?? "", start.col, end.col);
	}
	const first = lines[start.line] ?? "";
	const last = lines[end.line] ?? "";
	const parts: string[] = [sliceLine(first, start.col, first.length)];
	for (let i = start.line + 1; i < end.line; i += 1) {
		const line = lines[i] ?? "";
		parts.push(sliceLine(line, 0, line.length));
	}
	parts.push(sliceLine(last, 0, end.col));
	return parts.join("\n");
}

/** 按逻辑行切出选中的纯文本（无框线、无行尾补齐；软折行不乱插换行，跨逻辑行才用 \n）。 */
export function sliceLogicalSelection(lines: readonly string[], a: EditorPoint, b: EditorPoint): string {
	return sliceSelectionWith(lines, a, b, (lineText, start, end) => lineText.slice(start, end));
}

/** 展开一行选区内真实登记的长粘贴占位符；普通手写标记保持原样。 */
function sliceExpandedLine(editor: object, lineText: string, start: number, end: number): string {
	if (end <= start) return "";
	const spans = editorPasteSpans(editor, lineText);
	if (spans.length === 0) return lineText.slice(start, end);
	let out = "";
	let pos = start;
	for (const span of spans) {
		if (span.end <= start) continue;
		if (span.start >= end) break;
		if (span.start > pos) out += lineText.slice(pos, span.start);
		out += span.expanded;
		pos = span.end;
		if (pos >= end) break;
	}
	if (pos < end) out += lineText.slice(pos, end);
	return out;
}

function sliceExpandedLogicalSelection(
	editor: object,
	lines: readonly string[],
	a: EditorPoint,
	b: EditorPoint,
): string {
	return sliceSelectionWith(lines, a, b, (lineText, start, end) =>
		sliceExpandedLine(editor, lineText, start, end));
}

/** 原子粘贴占位符内部不落点，靠近哪侧就吸附到哪侧边界。 */
function snapPointToPaste(editor: object, lines: readonly string[], point: EditorPoint): EditorPoint {
	const lineText = lines[point.line] ?? "";
	const spans = editorPasteSpans(editor, lineText);
	for (const span of spans) {
		if (point.col > span.start && point.col < span.end) {
			const toStart = point.col - span.start;
			const toEnd = span.end - point.col;
			return { line: point.line, col: toStart <= toEnd ? span.start : span.end };
		}
	}
	return point;
}

/** 用 insert 替换选区，返回替换后的行数组与选区起点光标位置（供 Backspace/Delete/改写复用）。 */
export function spliceLogicalSelection(
	lines: readonly string[],
	a: EditorPoint,
	b: EditorPoint,
	insert: string,
): { lines: string[]; cursorLine: number; cursorCol: number } {
	const safe = lines.length > 0 ? [...lines] : [""];
	const { start, end } = orderedEditorSelection(clampPoint(a, safe), clampPoint(b, safe));
	const prefix = (safe[start.line] ?? "").slice(0, start.col);
	const suffix = (safe[end.line] ?? "").slice(end.col);
	const ins = insert.split("\n");
	let merged: string[];
	let cursorCol: number;
	if (ins.length === 1) {
		merged = [`${prefix}${ins[0]}${suffix}`];
		cursorCol = prefix.length + ins[0]!.length;
	} else {
		merged = [`${prefix}${ins[0]}`, ...ins.slice(1, -1), `${ins[ins.length - 1]}${suffix}`];
		cursorCol = ins[ins.length - 1]!.length;
	}
	const nextLines = [...safe.slice(0, start.line), ...merged, ...safe.slice(end.line + 1)];
	return { lines: nextLines, cursorLine: start.line + ins.length - 1, cursorCol };
}

export type SelectionKeyAction = "escape" | "clear" | "delete" | "replace";

function isEmptyBracketedPaste(data: string): boolean {
	const start = "\x1b[200~";
	const end = "\x1b[201~";
	return data.startsWith(start) && data.endsWith(end) &&
		data.length === start.length + end.length;
}

/** 有选区时的按键分类：Esc 只取消；方向/回车/Ctrl+C 清选区后走原生；退格删除；可打印/粘贴替换。 */
export function classifyEditorSelectionInput(data: string): SelectionKeyAction {
	if (matchesKey(data, "escape")) return "escape";
	if (matchesKey(data, "backspace") || matchesKey(data, "delete")) return "delete";
	if (matchesKey(data, "enter") || matchesKey(data, "tab")) return "clear";
	for (const key of ["up", "down", "left", "right", "pageUp", "pageDown"] as const) {
		if (matchesKey(data, key)) return "clear";
	}
	if (data.startsWith("\x1b[200~") || decodePrintableKey(data) !== undefined) return "replace";
	if (!data.startsWith("\x1b") && data.length > 0 && !/[\x00-\x1f\x7f]/u.test(data)) return "replace";
	return "clear";
}

const GRAPHEME_SEGMENTER = typeof Intl.Segmenter === "function"
	? new Intl.Segmenter(undefined, { granularity: "grapheme" })
	: undefined;

function graphemeUnits(text: string): Array<{ seg: string; index: number }> {
	if (!GRAPHEME_SEGMENTER) {
		const out: Array<{ seg: string; index: number }> = [];
		let idx = 0;
		for (const ch of text) { out.push({ seg: ch, index: idx }); idx += ch.length; }
		return out;
	}
	return Array.from(GRAPHEME_SEGMENTER.segment(text), (s) => ({ seg: s.segment, index: s.index }));
}

function visualColToLocalOffset(chunk: string, targetVisualCol: number): number {
	let v = 0;
	for (const { seg, index } of graphemeUnits(chunk)) {
		const w = Math.max(1, visibleWidth(seg));
		if (targetVisualCol < v + w) return index;
		v += w;
	}
	return chunk.length;
}

function localOffsetToVisualCol(chunk: string, localOffset: number): number {
	let v = 0;
	for (const { seg, index } of graphemeUnits(chunk)) {
		if (index >= localOffset) break;
		v += Math.max(1, visibleWidth(seg));
	}
	return v;
}

/**
 * 与 pi Editor.render() 完全一致的折行宽度与内边距。
 * 注意：pi 传给 getVisualLayout 的是 layoutWidth（扣除 paddingX*2 后的宽度），
 * 不是 innerWidth；若误传 innerWidth，长文本折行后的选区与高亮会和光标错位。
 */
export function editorLayoutMetrics(outerWidth: number): {
	innerWidth: number;
	paddingX: number;
	layoutWidth: number;
	textStartOuter: number;
} {
	const innerWidth = Math.max(1, outerWidth - BORDER_INSET * 2);
	const paddingX = Math.min(PROMPT_WIDTH, Math.max(0, Math.floor((innerWidth - 1) / 2)));
	const contentWidth = Math.max(1, innerWidth - paddingX * 2);
	const layoutWidth = Math.max(1, contentWidth - (paddingX ? 0 : 1));
	return { innerWidth, paddingX, layoutWidth, textStartOuter: BORDER_INSET + paddingX };
}

export class RoundedEditor extends EditorBase {
	/** 主题的默认边框色（off / 未知档位用它 → 在 system 主题下就是终端配色）。 */
	private readonly neutralBorder: (text: string) => string;
	/** bash 模式（`!` 开头）：边框与 `»` 都用 bashMode 色。 */
	private readonly paintBash: (text: string) => string;
	/** 当前思考档位（每帧读，档位变了边框色跟着变）。 */
	private readonly getThinkingLevel: () => string;
	/** 当前主题外观（用户金深/浅两版）；每帧读，切外观后 `❯` 跟着变。 */
	private readonly getAppearance: () => "dark" | "light" | undefined;
	/** 本次 render 已经算过的首个非空白字符（borderColor/prompt/firstContentLine 共用）。 */
	private renderLead: string | undefined;
	/** 档位 → 边框上色（按档位缓存，避免每帧重造闭包）。 */
	private borderLevel: string | undefined;
	private borderPaint: ((text: string) => string) | undefined;
	private selAnchor: EditorPoint | undefined;
	private selSnapshot: readonly string[] | undefined;
	private selCursor: EditorPoint | undefined;
	private selDragging = false;
	private readonly copyText: (text: string) => Promise<unknown>;

	constructor(
		tui: TUI,
		theme: EditorTheme,
		keybindings: KeybindingsManager,
		options: {
			paintBash: (text: string) => string;
			getThinkingLevel: () => string;
			getAppearance?: () => "dark" | "light" | undefined;
			copyText?: (text: string) => Promise<unknown>;
		},
	) {
		super(tui, theme, keybindings, { paddingX: PROMPT_WIDTH, embedWorkingStatus: true });
		this.neutralBorder = theme.borderColor;
		this.paintBash = options.paintBash;
		this.getThinkingLevel = options.getThinkingLevel;
		this.getAppearance = options.getAppearance ?? (() => undefined);
		this.copyText = options.copyText ?? copyToClipboard;
		this.refreshBorderPaint();

		// 边框色按**思考档位**自己算（四档映射，见 `thinkingBorderRgb()`）：
		// off/未知 → 终端默认色，minimal·low → 青，medium·high → 黄，xhigh·max → 红；
		// bash 模式（`!` 开头）优先用 bashMode。
		// pi 的 `updateEditorBorderColor()` 仍会往 `borderColor` 里写它自己那套 7 档
		// ramp，这里把 setter 吃掉（只保留 requestRender 带来的重绘），颜色以我们为准。
		Object.defineProperty(this, "borderColor", {
			configurable: true,
			enumerable: true,
			get: () =>
				this.leadingChar() === "!"
					? this.paintBash
					: (this.borderPaint ?? this.neutralBorder),
			set: () => {},
		});

		// 命令菜单的选中箭头 → 用主色；后面的命令名保持主题原来的强调色。
		// 与其他猴子补丁走同一道槽位接缝（prototype-patch.ts）：取真正属于 pi 的
		// selectedText 重建包装，所以同一主题实例下反复 /new、/resume 不会叠加；
		// 新编辑器替换旧实例时立即还原，session_shutdown 时再清理当前实例。
		const selectList = selectListTheme(theme);
		if (selectList !== undefined) patchSelectListTheme(selectList);
	}

	/** 防御性覆盖：pi-tui 当前直接读写 paddingX 字段、不经过这个方法；
	 * 调用 setPaddingX 时仍保持 PROMPT_WIDTH，不让内边距被改掉。 */
	override setPaddingX(_padding: number): void {
		super.setPaddingX(PROMPT_WIDTH);
	}

	/** 外部整段替换（setText）立即使旧选区失效，避免旧锚点误删新文本。 */
	["setText"](text: string): void {
		this.clearEditorSelection();
		super.setText(text);
	}

	/** 档位变了才重算边框上色（映射见 `thinkingBorderRgb()`）。 */
	private refreshBorderPaint(): void {
		const level = this.getThinkingLevel();
		if (this.borderLevel === level) return;
		this.borderLevel = level;
		const rgb = thinkingBorderRgb(level);
		this.borderPaint =
			rgb === undefined ? undefined : (text: string) => `${sgr(rgb)}${text}${RESET_FG}`;
	}

	/**
	 * 第一个非空白字符（`/`/`!`/其他）。
	 *
	 * 逐行扫描、找到就返回（可能跨行——用户把 `/` 敲在第二行也算命令模式），
	 * 不做 `getText().trimStart()`：后者会把整段输入（包括粘贴进来的几十 KB）
	 * 先 join 再复制一遍，而 render 每帧会问一次、borderColor 和 prompt 又各问一次。
	 */
	private leadingChar(): string {
		return this.renderLead ?? this.computeLeadingChar();
	}

	private computeLeadingChar(): string {
		const lines = editorLines(this);
		if (Array.isArray(lines)) {
			for (const line of lines) {
				for (let i = 0; i < line.length; i++) {
					const ch = line[i] ?? "";
					if (ch !== " " && ch !== "\t" && ch !== "\r") return ch;
				}
			}
			return "";
		}
		// 内部结构变化时的兼容路径。
		return this.getText().trimStart().slice(0, 1);
	}

	private prompt(): string {
		const lead = this.leadingChar();
		// 输入符号跟对应内容呼应：`❯` 用户色、`/`（⌘）主色、`!`（»）内置工具族色。
		// 边框颜色另在外层按档位/bashMode 取，二者互不影响。
		if (lead === "/") return `${sgr(PALETTE_ACCENT)}⌘${RESET_FG}`;
		if (lead === "!") return `${sgr(PALETTE_TOOL_CORE)}»${RESET_FG}`;
		return `${sgr(userColorFor(this.getAppearance()))}❯${RESET_FG}`;
	}

	private firstContentLine(line: string): string {
		const padding = " ".repeat(PROMPT_WIDTH);
		if (!line.startsWith(padding)) return line;
		return this.prompt() + " " + line.slice(PROMPT_WIDTH);
	}

	override render(width: number): string[] {
		// 每帧只扫一遍输入：borderColor（2 次）、prompt、firstContentLine 都读缓存。
		this.renderLead = this.computeLeadingChar();
		this.refreshBorderPaint();
		// pi 1.6 的 `Editor.render()` 声明为 `string[]`（Box/Markdown/ScrollView
		// 已声明为 `readonly string[]`），所以这里直接返回满足当前类型契约。
		if (width < 8) return super.render(width);

		const inner = super.render(width - BORDER_INSET * 2);
		const autoHeight =
			editorAutocompleteHeight(this);
		// [0] 上边框，[1..bottomIndex-1] 内容，[bottomIndex] 下边框，其后是自动补全列表
		const bottomIndex = Math.max(1, inner.length - 1 - autoHeight);
		const border = this.borderColor;
		const side = border("│");

		const lines: string[] = [];
		for (let i = 0; i < inner.length; i++) {
			const line = inner[i] ?? "";
			if (i === 0) {
				lines.push(border("╭") + line + border("╮"));
			} else if (i === bottomIndex) {
				lines.push(border("╰") + line + border("╯"));
			} else if (i < bottomIndex) {
				lines.push(side + (i === 1 ? this.firstContentLine(line) : line) + side);
			} else {
				// 自动补全列表保持在输入框下方；补 1 列缩进，与框内内容对齐
				lines.push(" ".repeat(BORDER_INSET) + line);
			}
		}
		return this.paintEditorSelection(lines, width, bottomIndex);
	}

	private clearEditorSelection(): void {
		this.selAnchor = undefined;
		this.selSnapshot = undefined;
		this.selCursor = undefined;
		this.selDragging = false;
	}

	private captureSelectionModel(): void {
		const lines = editorLines(this);
		this.selSnapshot = Array.isArray(lines) ? [...lines] : undefined;
		const cur = editorCursorPos(this);
		this.selCursor = cur ? { line: cur.line, col: cur.col } : undefined;
	}

	private updateSelectionCursor(): void {
		const cur = editorCursorPos(this);
		this.selCursor = cur ? { line: cur.line, col: cur.col } : undefined;
	}

	private selectionModelCurrent(lines: readonly string[], cur: EditorPoint): boolean {
		const snapshot = this.selSnapshot;
		if (!snapshot || snapshot.length !== lines.length) return false;
		for (let i = 0; i < snapshot.length; i += 1) {
			if (snapshot[i] !== lines[i]) return false;
		}
		if (cur.line < 0 || cur.line >= lines.length) return false;
		const lineText = lines[cur.line] ?? "";
		if (cur.col < 0 || cur.col > lineText.length) return false;
		const tracked = this.selCursor;
		if (tracked && (tracked.line !== cur.line || tracked.col !== cur.col)) return false;
		return true;
	}

	private activeBounds(): { start: EditorPoint; end: EditorPoint } | undefined {
		if (!this.selAnchor) return undefined;
		const cur = editorCursorPos(this);
		const lines = editorLines(this);
		if (!cur || !lines || !this.selectionModelCurrent(lines, cur)) {
			this.clearEditorSelection();
			return undefined;
		}
		const anchor = snapPointToPaste(this, lines, clampPoint(this.selAnchor, lines));
		const cursor = snapPointToPaste(this, lines, clampPoint(cur, lines));
		const b = orderedEditorSelection(anchor, cursor);
		return b.start.line === b.end.line && b.start.col === b.end.col ? undefined : b;
	}

	/** 外框坐标（含左框线）→ 逻辑行/字符列，与 pi 原生 handleMouse 命中口径一致。 */
	private mapMouseToPoint(x: number, y: number, width: number, snapToPaste = true): EditorPoint | undefined {
		if (width < 8) return undefined;
		const m = editorLayoutMetrics(width);
		const rows = editorVisualRows(this, m.layoutWidth);
		if (!rows?.length) return undefined;
		const visible = editorVisibleLineCount(this) || rows.length;
		const rowInView = Math.max(0, Math.min(visible - 1, Math.trunc(y) - 1));
		const visualIndex = Math.max(0, Math.min(rows.length - 1, editorScrollOffset(this) + rowInView));
		const vl = rows[visualIndex];
		if (!vl) return undefined;
		const modelLines = editorLines(this) ?? [];
		const lineText = modelLines[vl.logicalLine] ?? "";
		const chunk = lineText.slice(vl.startCol, vl.startCol + vl.length);
		let local = visualColToLocalOffset(chunk, Math.max(0, Math.trunc(x) - m.textStartOuter));
		const isLastSegment = visualIndex === rows.length - 1 || rows[visualIndex + 1]?.logicalLine !== vl.logicalLine;
		if (!isLastSegment && local === chunk.length && chunk.length > 0) {
			const units = graphemeUnits(chunk);
			if (units.length > 0) local = units[units.length - 1]!.index;
		}
		const point = { line: vl.logicalLine, col: vl.startCol + local };
		return snapToPaste ? snapPointToPaste(this, modelLines, point) : point;
	}

	/** 只给内容列内的选区范围加反显，绝不触碰左右框线与 `❯` 前缀。 */
	private paintEditorSelection(lines: string[], width: number, bottomIndex: number): string[] {
		if (width < 8) return lines;
		const bounds = this.activeBounds();
		if (!bounds) return lines;
		const m = editorLayoutMetrics(width);
		const { layoutWidth, textStartOuter } = m;
		const maxTextOuter = Math.max(textStartOuter, width - BORDER_INSET);
		const visualRows = editorVisualRows(this, layoutWidth) ?? [];
		const scroll = editorScrollOffset(this);
		const modelLines = editorLines(this) ?? [];
		const maxRow = Math.min(bottomIndex - 1, editorVisibleLineCount(this));
		for (let r = 1; r <= maxRow; r += 1) {
			const vl = visualRows[scroll + r - 1];
			if (!vl || vl.logicalLine < bounds.start.line || vl.logicalLine > bounds.end.line) continue;
			const text = modelLines[vl.logicalLine] ?? "";
			const chunkStart = vl.startCol;
			const chunkEnd = vl.startCol + vl.length;
			const selLo = vl.logicalLine === bounds.start.line ? Math.max(bounds.start.col, chunkStart) : chunkStart;
			const selHi = vl.logicalLine === bounds.end.line ? Math.min(bounds.end.col, chunkEnd) : chunkEnd;
			if (selHi <= selLo) continue;
			const chunk = text.slice(chunkStart, chunkEnd);
			const rowTextEnd = Math.min(maxTextOuter, textStartOuter + visibleWidth(chunk));
			const fromOuter = Math.min(rowTextEnd, Math.max(textStartOuter, textStartOuter + localOffsetToVisualCol(chunk, selLo - chunkStart)));
			const toOuter = Math.min(rowTextEnd, textStartOuter + localOffsetToVisualCol(chunk, selHi - chunkStart));
			lines[r] = highlightColumnRange(lines[r] ?? "", fromOuter, toOuter);
		}
		return lines;
	}

	override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		// Pi 1.12 fullscreen 仍可能把鼠标直接派发给下层输入框：结果弹窗活跃时
		// press/click 只认领不动作，避免移动光标、开始划选或触发复制。
		if (isResultOverlayActive()) return { handled: true };
		// render 给每行加了左右边框（内容整体右移 1 列），并且是用 width-2 调 super.render：
		// 传给 Editor 的坐标必须同步回“无边框”的空间。输入框正文划选返回 capture 接管拖拽，
		// 绕过宿主整屏网格选区，保证只复制逻辑文本、不带上边框。
		if (event.width < 8) {
			this.clearEditorSelection();
			return super.handleMouse(event);
		}
		const innerEvent = {
			...event,
			x: Math.max(0, event.x - BORDER_INSET),
			width: Math.max(1, event.width - BORDER_INSET * 2),
		};
		const visible = editorVisibleLineCount(this);
		const autoStart = (visible || 1) + 2;
		if (editorAutocompleteHeight(this) > 0 && event.y >= autoStart) {
			this.clearEditorSelection();
			return super.handleMouse(innerEvent);
		}
		if (event.type === "press" && event.button === "left") {
			if (event.y >= 1 && event.y <= visible) {
				const pt = this.mapMouseToPoint(event.x, event.y, event.width);
				if (pt && setEditorCursorPos(this, pt.line, pt.col)) {
					const actual = editorCursorPos(this) ?? pt;
					this.selAnchor = snapPointToPaste(this, editorLines(this) ?? [], actual);
					this.selDragging = true;
					this.captureSelectionModel();
					exitEditorHistoryBrowsing(this);
					return { handled: true, capture: true, focus: true };
				}
			}
			this.clearEditorSelection();
			return super.handleMouse(innerEvent);
		}
		if (event.type === "drag" && this.selDragging && this.selAnchor) {
			if (event.y < 1) setEditorScrollOffset(this, editorScrollOffset(this) - 2);
			else if (event.y > visible) setEditorScrollOffset(this, editorScrollOffset(this) + 2);
			const pt = this.mapMouseToPoint(event.x, event.y, event.width);
			if (pt && setEditorCursorPos(this, pt.line, pt.col)) this.updateSelectionCursor();
			return { handled: true, render: true };
		}
		if (event.type === "release" && this.selDragging) {
			this.selDragging = false;
			const bounds = this.activeBounds();
			if (!bounds) {
				this.clearEditorSelection();
				return { handled: true, render: true };
			}
			const text = sliceExpandedLogicalSelection(this, editorLines(this) ?? [], bounds.start, bounds.end);
			if (text) void Promise.resolve(this.copyText(text)).catch(() => {});
			return { handled: true, render: true };
		}
		if (event.type === "click") {
			this.clearEditorSelection();
			// 点进真实长粘贴占位符内部时，把光标放到最近的占位符边界，
			// 不让后续输入/退格从占位符中间切坏标记。普通位置仍交给原生 click。
			if (event.button === "left" && event.y >= 1 && event.y <= visible) {
				const raw = this.mapMouseToPoint(event.x, event.y, event.width, false);
				if (raw) {
					const snapped = snapPointToPaste(this, editorLines(this) ?? [], raw);
					if (snapped.line !== raw.line || snapped.col !== raw.col) {
						setEditorCursorPos(this, snapped.line, snapped.col);
						return { handled: true, render: true };
					}
				}
			}
			return super.handleMouse(innerEvent);
		}
		return super.handleMouse(innerEvent);
	}

	override handleInput(data: string): void {
		const bounds = this.activeBounds();
		if (!bounds) {
			if (this.selAnchor || this.selSnapshot || this.selCursor) this.clearEditorSelection();
			super.handleInput(data);
			return;
		}
		const action = classifyEditorSelectionInput(data);
		if (action === "escape") {
			this.clearEditorSelection();
			this.tui.requestRender();
			return;
		}
		if (action === "clear") {
			this.clearEditorSelection();
			super.handleInput(data);
			return;
		}
		if (action === "replace" && isEmptyBracketedPaste(data)) {
			// 空粘贴不替换选区：草稿、光标与原选区都保持不变。
			this.tui.requestRender();
			return;
		}
		const model = editorLines(this) ?? [""];
		const next = spliceLogicalSelection(model, bounds.start, bounds.end, "");
		if (action === "delete") {
			this.clearEditorSelection();
			const result = applyEditorSelectionEdit(this, next.lines, next.cursorLine, next.cursorCol);
			this.tui.requestRender();
			if (result === "unsupported") super.handleInput(data);
			return;
		}
		// replace：删除选区与原生插入/粘贴合并为一次编辑事务，只压一次旧快照。
		// 形状缺失时不再改文本，直接让原生输入在当前位置执行（只执行一次）。
		const result = applyEditorSelectionEdit(
			this,
			next.lines,
			next.cursorLine,
			next.cursorCol,
			() => {
				super.handleInput(data);
			},
		);
		if (result === "applied") {
			this.clearEditorSelection();
		} else if (result === "unsupported") {
			this.clearEditorSelection();
			super.handleInput(data);
		}
		// reverted：原生未处理输入，applyEditorSelectionEdit 已恢复原文与光标，保留原选区。
		this.tui.requestRender();
	}
}

export function setupRoundedEditor(pi: ExtensionAPI): void {
	// 工厂期就打上，session_start 重打、session_shutdown 恢复：和 extension.ts 的原型补丁
	// 共用同一套生命周期（/tree 的摘要指示器随时可能出现）。
	withPrototypePatch(pi, patchSummaryStatusIndicators, unpatchSummaryStatusIndicators);
	/** 统一动画节拍的退订函数（见 motion.ts 的 subscribeAnimationTick）。 */
	let unsubscribeBreath: (() => void) | undefined;
	let breathingStartedAt = 0;

	const stopBreathing = (): void => {
		unsubscribeBreath?.();
		unsubscribeBreath = undefined;
	};

	const startBreathing = (ctx: ExtensionContext): void => {
		stopBreathing();
		breathingStartedAt = Date.now();
		// 不自己开定时器：与信息条共用 motion.ts 的统一节拍（ANIMATION_TICK_MS），
		// 这样任务期间的整屏重渲染次数不再叠加。
		if (typeof ctx.ui.setWorkingMessage !== "function") return;
		const paint = (now: number): void => {
			ctx.ui.setWorkingMessage(workingMessage(now - breathingStartedAt, WORKING_TEXT));
		};
		paint(Date.now());
		unsubscribeBreath = subscribeAnimationTick("working-message", paint);
	};

	const applyWorkingStyle = (ctx: ExtensionContext): void => {
		if (typeof ctx.ui.setWorkingIndicator === "function") {
			ctx.ui.setWorkingIndicator({ frames: WORKING_FRAMES, intervalMs: WORKING_INTERVAL_MS });
		}
		if (typeof ctx.ui.setWorkingMessage === "function") {
			ctx.ui.setWorkingMessage(workingMessage(0, WORKING_TEXT));
		}
	};

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		stopBreathing();
		applyWorkingStyle(ctx);
		// 生成/压缩中途切会话（/new、/fork、resize 重绑）不能把呼吸停在第 0 帧。
		if (!ctx.isIdle()) startBreathing(ctx);
		if (typeof ctx.ui.setEditorComponent !== "function") return;
		ctx.ui.setEditorComponent((tui, theme, keybindings) =>
			new RoundedEditor(tui, theme, keybindings, {
				paintBash: (text) => ctx.ui.theme.fg("bashMode", text),
				// 每帧读：面板里改档位后，下一次重绘边框色就跟着变。
				getThinkingLevel: () => pi.getThinkingLevel(),
				// 用户金深/浅两版：切外观后 `❯` 跟着变（`userColorFor`）。
				getAppearance: () =>
					themePaletteAppearance(ctx.ui.theme),
			}),
		);
	});

	pi.on("agent_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		startBreathing(ctx);
	});

	pi.on("agent_settled", () => {
		stopBreathing();
	});

	pi.on("session_shutdown", () => {
		stopBreathing();
		// 选中箭头颜色是共享对象上的补丁，随会话收尾一起还原。
		restoreSelectListThemes();
	});
}
