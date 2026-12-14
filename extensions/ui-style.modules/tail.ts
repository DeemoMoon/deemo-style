/**
 * 视图缓存与实时尾窗：`CachedView`（按宽度缓存 + 统一截宽）、`LiveTailView`
 *（运行中的 tail -f 窗口）、`IndentedPreviewView`（⎿ 缩进结果区）。
 *
 * 依赖 `theme.ts`（缩进/连接符/颜色）与 `text.ts`（折叠预览格式化）。
 */

import { truncateToWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";
import {
	PREVIEW_CONNECTOR_FIRST,
	PREVIEW_CONNECTOR_REST,
	UI_INDENT,
	UI_INDENT_WIDTH,
	contentWidthOf,
} from "./theme.ts";
import type { ThemeLike } from "./theme.ts";
import {
	formatIndentedPreview,
} from "./connector-text.ts";
import { contentWindowRows } from "./content-window.ts";
import { targetText } from "./tool-target.ts";
import type { ToolTarget } from "./tool-target.ts";
import { ANIMATION_TICK_MS } from "./motion.ts";
import type {
	KeyHintFn,
} from "./pi-shapes.ts";


/**
 * 带渲染缓存的视图基类。
 *
 * **pi 1.6 起的只读约定**：`Component.render()` 返回 `readonly string[]`，容器在
 * 子组件未变时会**复用同一个数组**（pi-tui 的 `renderChildLines` 用 `sameLines`
 * 判定，`a === b` 直接走快路径）。
 *
 * 因此这里有一条铁律：**缓存命中就返回同一个数组实例，但永不原地改它**；
 * 内容一变就重新造数组（`renderLines()` 已经返回新数组，`.map()` 又复制一次）。
 * 谁要是 `view.render(w).push(...)` 或者 `lines[i] = ...`，就会让 pi 认为"没变"
 * 而画面冻住——那类改动必须先 `[...lines]` 复制一份。
 */
export abstract class CachedView implements Component {
	private cachedWidth?: number;
	private cachedKey?: string;
	private cachedLines?: string[];

	/**
	 * 本次 render 取的时间戳。**一帧只取一次钟**：`cacheKey()` 与 `renderLines()`
	 * 看到的是同一个 `now`，要按节拍变号的子类用它（别在 cacheKey 里再读一次钟，
	 * 否则同一帧里两处会差几毫秒，缓存键和画面不同源）。
	 */
	protected renderNow = 0;

	/**
	 * 除宽度之外会影响输出的状态；默认无。
	 * 注意：每次 render 都会调用它（包括命中缓存的那次），子类要保证它便宜；
	 * 需要“算一次给 renderLines 用”的值可以在这里记到字段上。
	 */
	protected cacheKey(_now: number): string {
		return "";
	}

	/**
	 * 时间戳 → 节拍序号。内容不变、节拍跨过一格时缓存键必须变号，否则扫光/耗时会
	 * 停在缓存里。默认用全局统一节拍（`ANIMATION_TICK_MS`，见 motion.ts）。
	 */
	protected tick(now: number, tickMs: number = ANIMATION_TICK_MS): number {
		return Math.floor(now / tickMs);
	}

	invalidate(): void {
		this.cachedWidth = undefined;
		this.cachedKey = undefined;
		this.cachedLines = undefined;
	}

	render(width: number): string[] {
		const now = Date.now();
		this.renderNow = now;
		const key = this.cacheKey(now);
		if (this.cachedLines !== undefined && this.cachedWidth === width && this.cachedKey === key) {
			return this.cachedLines;
		}
		this.cachedWidth = width;
		this.cachedKey = key;
		this.cachedLines = this.renderLines(width).map((line) =>
			truncateToWidth(line, Math.max(1, width), "…"),
		);
		return this.cachedLines;
	}

	/** 子类实现：生成宽度内的行，不用自己截断。 */
	protected abstract renderLines(width: number): string[];
}

/**
 * 宽度 + 内容签名 → 行 的缓存（三.3）。
 *
 * `StatusLineFooter` / `ExecBoxView` 原先各自手写 `cachedWidth/cachedKey/cachedLines`，
 * 这里抽成一份。`get(width, key, compute)` 命中直接返回上次结果；`compute` 只在
 * 宽度或签名变化时调用。
 */
export class WidthKeyCache {
	private width = Number.NaN;
	private key = "";
	private lines: string[] | undefined;

	get(width: number, key: string, compute: () => string[]): string[] {
		if (this.lines !== undefined && this.width === width && this.key === key) return this.lines;
		this.width = width;
		this.key = key;
		this.lines = compute();
		return this.lines;
	}

	invalidate(): void {
		this.lines = undefined;
		this.key = "";
		this.width = Number.NaN;
	}
}

// ---- 运行中实时尾窗（tail -f）----------------------------------------------
//
// 运行中的块只显示"最新 N 行"的尾窗：固定高度 → transcript 不抖、不跳屏，
// 每帧成本只跟窗口大小有关（不随输出总量增长）。
// 没有打字机：终端 ~20fps 下"逐字"本来就看不见，反而会让末行闪烁/窗口频繁重排。
// 只保留行渐变（顶 dim → 底正常色）与末尾静态光标（▍）。

/**
 * 取文本最后 `maxLines` 行（反向扫描，O(窗口) 而不是 O(全文)）。
 * `more` = 前面还有没显示的内容（用来放折叠提示行）。
 */
/** 反向取尾窗时最多回看的源行数（防止超长文本逐行回扫）。 */
const TAIL_MAX_SOURCE_LINES = 40;

/**
 * 取文本末尾的**可视行**窗口（按 width 换行后取最后 rows 行）。
 *
 * 为什么不能只按源行数取：思考链/日志经常是"一整段没有换行"，一条源行会被
 * 折成几十行——那样窗口高度会随内容增长而不断变大，屏幕就一直抖。
 * 这里按折行后的可视行数封顶，高度恒定。
 */
export function tailVisualRows(
	text: string,
	rows: number,
	width: number,
): { rows: string[]; more: boolean } {
	if (rows <= 0) return { rows: [], more: text.length > 0 };
	const contentWidth = Math.max(1, width);
	// 只保留够填满窗口的尾巴：窗口以外的前缀直接丢掉（并标记 more）
	const limit = contentWidth * 3 * rows;
	let body = text;
	let cut = false;
	if (body.length > limit) {
		let start = body.length - limit;
		// 不要从代理对的低位开始切，否则会留下孤立 surrogate。
		const code = body.charCodeAt(start);
		if (code >= 0xdc00 && code <= 0xdfff) start -= 1;
		body = body.slice(start);
		cut = true;
	}

	let end = body.length;
	while (end > 0) {
		const ch = body[end - 1];
		if (ch !== "\n" && ch !== "\r") break;
		end--;
	}
	if (end === 0) return { rows: [], more: false };

	// 反向收集可视行，最后一次 reverse 归位（比每行 unshift 少搬数据）。
	const segments: string[] = [];
	let cursor = end;
	for (let lineCount = 0; cursor > 0 && lineCount < TAIL_MAX_SOURCE_LINES; lineCount++) {
		const newline = body.lastIndexOf("\n", cursor - 1);
		const start = newline === -1 ? 0 : newline + 1;
		let line = body.slice(start, cursor);
		if (line.endsWith("\r")) line = line.slice(0, -1);
		const wrapped = wrapTextWithAnsi(line, contentWidth);
		for (let i = wrapped.length - 1; i >= 0; i--) segments.push(wrapped[i]!);
		cursor = newline === -1 ? 0 : newline;
		if (segments.length >= rows) break;
	}
	// 注意顺序：下面 splice 会就地把 more 置 true，这一行必须写在它之前；
	// 以后要合并成一句的话得写 `more ||= cut || cursor > 0`。
	let more = cut || cursor > 0;
	if (segments.length > rows) {
		segments.splice(0, segments.length - rows);
		more = true;
	}
	segments.reverse();
	return { rows: segments, more };
}

/**
 * 取**正文**尾窗（不含提示行）。
 *
 * `maxLines` 是正文行数；提示行由调用方另加（契约三、6：「N 行正文 + 可选 1 行提示」），
 * 所以这里**不**预留提示额度——提示不能挤掉正文。隐藏行数用
 * `hiddenRowCount(text, rows.length, width)` 算（唯一口径）。
 */
export function tailWindow(
	text: string,
	maxLines: number,
	width: number,
): { rows: string[]; more: boolean } {
	return tailVisualRows(text, maxLines, width);
}

/**
 * 文本按 width 折行后的**可视行数**（尾部空行与 `tailVisualRows` 同一口径：不算）。
 *
 * 给「… 还有 N 行」提示用：尾窗按可视行封顶，因此隐藏行数也只能按可视行算
 * （按源行数算的话，一整段无换行的思考/日志会报「还有 0 行」）。
 * `skipEmptyLines`（web 结果窗口用）把段落空行也跳过——空行不占窗口，也不算隐藏行。
 * 成本 O(文本长度)；调用方只在**真有隐藏内容**（或已按内容指纹缓存）时才调。
 */
export function visualRowCount(
	text: string,
	width: number,
	options: { skipEmptyLines?: boolean } = {},
): number {
	let end = text.length;
	while (end > 0) {
		const ch = text[end - 1];
		if (ch !== "\n" && ch !== "\r") break;
		end--;
	}
	if (end === 0) return 0;

	const contentWidth = Math.max(1, width);
	let rows = 0;
	let start = 0;
	while (start < end) {
		const newline = text.indexOf("\n", start);
		const lineEnd = newline === -1 || newline >= end ? end : newline;
		let line = text.slice(start, lineEnd);
		if (line.endsWith("\r")) line = line.slice(0, -1);
		if (!(options.skipEmptyLines === true && line.trim() === "")) {
			rows += wrapTextWithAnsi(line, contentWidth).length;
		}
		if (newline === -1 || newline >= end) break;
		start = newline + 1;
	}
	return rows;
}

/**
 * 隐藏的可视行数 = max(0, 正文总可视行 - 窗口正文行数)。
 *
 * **唯一出处**：实时尾窗（`LiveTailView`）、思考块、web 统一窗口都调这里；
 * `skipEmptyLines` 参数化「空行不占窗口」（web 结果把段落空行压掉，其余块不过滤）。
 */
export function hiddenRowCount(
	text: string,
	visibleRows: number,
	width: number,
	options: { skipEmptyLines?: boolean } = {},
): number {
	return Math.max(0, visualRowCount(text, width, options) - visibleRows);
}

/** 实时尾窗的数据源（各块自己实现）。 */

interface LiveTailSource {
	/** 当前完整文本（会随流式增长）。 */
	text(): string;
	/** 块是否已结束（结束时立刻全显示）。 */
	finished(): boolean;
}

/** 实时尾窗的渲染选项。 */
interface LiveTailOptions {
	/** 窗口最多显示多少行。 */
	maxLines: number;
	/** 运行中在最后一行追一个静态光标（不闪）。 */
	cursor?: boolean;
	/**
	 * 额外的左缩进（默认空串）。嵌在别的块里时用它整体再缩进一级，
	 * 与调用方自己画的行保持同一列。
	 */
	indent?: string;
	/**
	 * 第一行是否用 `⎿` 连接符（默认 true）。
	 *
	 * 外面已经用 `⎿` 挂了别的东西（例如子代理块的任务行）时传 false，
	 * 窗口内容全部走等宽续行前缀，避免一层里出现两个 `⎿`。
	 */
	firstConnector?: boolean;
	/**
	 * 顶部提示（走 `hiddenLinesHint`，`… 还有 N 行（键位 展开）`）；给 undefined 表示不显示。
	 *
	 * 回调收隐藏的**可视行数**：尾窗按可视行封顶，「还有几行」也只能按可视行报。
	 * 提示行**不占** `maxLines` 的正文额度（正文 N 行 + 可选 1 行提示）。
	 */
	moreHint?: (hidden: number) => string;
	/** 行着色（默认按"上暗下亮"渐变）。 */
	colorize?: (line: string, index: number, total: number) => string;
	/** 使用统一块窗口：完成态总高 4（提示 + 3 尾行），运行态尾 4。 */
	unifiedWindow?: boolean;
	/** 带语义的目标，作为统一内容窗口的首部输入。 */
	target?: ToolTarget;
	/** 空行不占窗口（web 正文/结果清单）。 */
	skipEmptyLines?: boolean;
}

/**
 * 运行中的实时尾窗：`⎿ 最新一行 / 续行…`，高度上限 = maxLines。
 *
 * 视觉：上一行 dim、中间 muted、最后一行正常色（终端做不了纵向渐变，按行分档
 * 就能读出"内容在往上流"）；末行追一个静态 `▍` 表示还在输出。
 * 只做行渐变 + 末行静态光标；内容直接读实时文本（每帧按内容指纹缓存，不需额外快照）。
 */
export class LiveTailView extends CachedView {
	private readonly source: LiveTailSource;
	private readonly options: LiveTailOptions;
	private readonly theme: ThemeLike;

	constructor(source: LiveTailSource, theme: ThemeLike, options: LiveTailOptions) {
		super();
		this.source = source;
		this.theme = theme;
		this.options = options;
	}

	/**
	 * 缓存键：实时文本的**内容指纹** + 是否结束。（cacheKey 必须是纯的：只读 source.text()。）
	 *
	 * 只看长度是不够的：尾窗源（`LIVE_TAIL_CHARS` 切片）长度恒定内容却一直在变，
	 * 那样会命中旧帧、面板冻住。这里取首/中/尾各一小段字符当指纹——
	 * 对"窗口内容整体平移"最敏感，成本 O(1)，不必整串比对。
	 */
	protected override cacheKey(): string {
		const text = this.source.text();
		const mid = text.length >> 1;
		return [
			text.length,
			this.source.finished() ? 1 : 0,
			text.slice(0, 24),
			text.slice(Math.max(0, mid - 12), mid + 12),
			text.slice(-24),
		].join("\u0000");
	}

	protected renderLines(width: number): string[] {
		const text = this.source.text();
		const finished = this.source.finished();
		const indent = this.options.indent ?? "";
		if (this.options.unifiedWindow === true) {
			return this.renderUnifiedLines(width, text, finished, indent);
		}
		// 光标要占 1 列：不预留的话，满宽的最后一行会被 CachedView 截成 "…"，
		// 正好把最新的一个字和光标一起吃掉。
		const reserveCursor = !finished && this.options.cursor !== false ? 1 : 0;
		const contentWidth = contentWidthOf(width, { nest: indent, extra: reserveCursor });
		const { rows, more } = tailWindow(text, this.options.maxLines, contentWidth);
		if (rows.length === 0 && !more) return [];

		const out: string[] = [];
		// 第一行用 ⎿ 连接符，其余用等宽续行前缀
		let firstLine = true;
		const emit = (segments: string[]): void => {
			if (segments.length === 0) return;
			segments.forEach((segment, index) => {
				const connector = firstLine && index === 0 && this.options.firstConnector !== false;
				const prefix = connector ? PREVIEW_CONNECTOR_FIRST : PREVIEW_CONNECTOR_REST;
				out.push(UI_INDENT + indent + prefix + segment);
			});
			firstLine = false;
		};

		if (more && this.options.moreHint !== undefined) {
			// 提示行固定高度的 1 行（不折行）：折行会突破"正文 N 行 + 1 行提示"的
			// 高度承诺（块高变化会让整个 transcript 跳动）。隐藏行数按可视行算。
			const hidden = hiddenRowCount(text, rows.length, contentWidth);
			const hint = wrapTextWithAnsi(this.theme.fg("muted", this.options.moreHint(hidden)), contentWidth)[0];
			if (hint !== undefined) emit([hint]);
		}

		const total = rows.length;
		rows.forEach((row, index) => {
			const styled = this.options.colorize
				? this.options.colorize(row, index, total)
				: this.gradient(row, index, total);
			emit([styled]);
		});

		if (!finished && this.options.cursor !== false && out.length > 0) {
			const last = out.length - 1;
			out[last] = `${out[last]}${this.theme.fg("dim", "▍")}`;
		}
		return out;
	}

	/** 默认渐变：第一行 dim、中间 muted、最后一行正常色。 */
	/** 统一窗口路径：提示固定在顶部，提示占总窗口 4 行中的 1 行。 */
	private renderUnifiedLines(width: number, text: string, finished: boolean, indent: string): string[] {
		const reserveCursor = !finished && this.options.cursor !== false ? 1 : 0;
		const contentWidth = contentWidthOf(width, { nest: indent, extra: reserveCursor });
		const target = this.options.target === undefined
			? undefined
			: targetText(this.options.target, contentWidth);
		const content = target === undefined || text === "" ? (target ?? text) : `${target}\n${text}`;
		const window = contentWindowRows(content, contentWidth, {
			running: !finished,
			maxRows: this.options.maxLines,
			skipEmptyLines: this.options.skipEmptyLines,
			hint: this.options.moreHint,
		});
		if (window.rows.length === 0 && window.hint === undefined) return [];

		const out: string[] = [];
		const emit = (line: string, first: boolean): void => {
			const prefix = first && this.options.firstConnector !== false
				? PREVIEW_CONNECTOR_FIRST
				: PREVIEW_CONNECTOR_REST;
			out.push(UI_INDENT + indent + prefix + line);
		};
		if (window.hint !== undefined) emit(this.theme.fg("muted", window.hint), out.length === 0);
		window.rows.forEach((row, index) => {
			const styled = this.options.colorize
				? this.options.colorize(row, index, window.rows.length)
				: this.theme.fg("text", row);
			emit(styled, out.length === 0);
		});
		if (!finished && this.options.cursor !== false && out.length > 0) {
			const last = out.length - 1;
			const body = truncateToWidth(out[last] ?? "", Math.max(0, width - 1), "");
			out[last] = `${body}${this.theme.fg("dim", "▍")}`;
		}
		return out;
	}

	private gradient(line: string, index: number, total: number): string {
		if (total <= 1) return this.theme.fg("text", line);
		if (index === total - 1) return this.theme.fg("text", line);
		if (index === 0) return this.theme.fg("dim", line);
		return this.theme.fg("muted", line);
	}
}

/** 结果区视图：按宽度缓存 + 统一 3 列缩进（各工具面板共用）。 */
export class IndentedPreviewView extends CachedView {
	private readonly sourceLines: string[];
	private readonly expanded: boolean;
	private readonly isError: boolean;
	private readonly theme: ThemeLike;
	private readonly options: {
		emptyLabel?: string;
		colorize?: (line: string) => string;
		keyHint?: KeyHintFn;
		target?: ToolTarget;
	};

	constructor(
		sourceLines: string[],
		expanded: boolean,
		isError: boolean,
		theme: ThemeLike,
		options: {
			emptyLabel?: string;
			colorize?: (line: string) => string;
			keyHint?: KeyHintFn;
		} = {},
	) {
		super();
		this.sourceLines = sourceLines;
		this.expanded = expanded;
		this.isError = isError;
		this.theme = theme;
		this.options = options;
	}

	protected renderLines(width: number): string[] {
		const target = this.options.target === undefined
			? undefined
			: targetText(this.options.target, contentWidthOf(width));
		const sourceLines = target === undefined ? this.sourceLines : [target, ...this.sourceLines];
		return formatIndentedPreview(
			sourceLines,
			this.expanded,
			this.isError,
			this.theme,
			width - UI_INDENT_WIDTH,
			this.options,
		).map((line) => UI_INDENT + line);
	}
}


