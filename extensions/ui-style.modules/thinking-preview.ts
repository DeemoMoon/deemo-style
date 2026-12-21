/**
 * 思考块：计时记录、标题 + 正文两段式（折叠 = 统一 4 行窗口；展开 = pi 的 Markdown）。
 *
 * pi 的思考块是「单行标签 / Markdown + 被 MouseRegion 包住的正文」：折叠态只有
 * 一行标签，展开态只剩正文。这里两边都改成「标题 + 正文」——标题永远在，展开只换
 * 正文。点击区域仍是 pi 的 MouseRegion（包住整个子组件），所以点标题和点正文一样都
 * 能收起。补丁本体（何时调用）在 `assistant.ts`。
 */

import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import {
	THINKING_REFRESH_MS,
	shimmerFrame,
} from "./motion.ts";
import {
	CachedView,
} from "./tail.ts";
import { contentWindowRows } from "./content-window.ts";
import {
	BlockHeaderView,
} from "./block-header.ts";
import {
	clockText,
	touchClock,
} from "./block-clock.ts";
import {
	takeTail,
} from "./text-preview.ts";
import type {
	BlockClock,
} from "./block-clock.ts";
import {
	contentWidthOf,
	ICON_THINKING,
	PALETTE_MUTED,
	PALETTE_THINK,
	PREVIEW_CONNECTOR_FIRST,
	PREVIEW_CONNECTOR_REST,
	RESET_FG,
	sgr,
	UI_INDENT,
} from "./theme.ts";
import { textVersion } from "./content-version.ts";
import { resetRenderedLines } from "./render-stats.ts";
import { hiddenLinesHint } from "./pi-shapes.ts";
import {
	assistantContentContainer,
	assistantHideThinkingBlock,
	assistantThinkingVisibilityOverrides,
	type PiRuntimeChild,
} from "./pi-host.ts";
export interface ThinkingMessageLike {
	content?: readonly { type?: string; thinking?: string }[];
	timestamp?: unknown;
}

interface ThinkingTiming extends BlockClock {
	unknown?: boolean;
	/** 已收到的思考正文行数，标题只在有正文时显示。 */
	lines?: number;
	/**
	 * 折叠态正文视图（⎿ 统一 4 行窗口）：跨 updateContent 复用。
	 *
	 * pi 每次 updateContent 都把 children 整个重建，`child.child` 是新的 Text；
	 * 如果这里也新建视图，快照/渲染缓存全部每帧清零——
	 * 表现就是末行一直闪烁、小窗口一直被重排（视觉上"抖"）。
	 */
	view?: ThinkingBodyView;
	/** 标题视图（共享块标题）：折叠/展开**共用同一个实例**，标题自然一模一样。 */
	header?: ThinkingHeaderView;
	/** 标题视图建成时的“已结束”状态（它变了才重建，否则标签会停在「思考中…」）。 */
	headerFinished?: boolean;
}

/** 键为 `<message.timestamp>:<runIndex>`，只在当前进程内有效。 */
const thinkingTimings = new Map<string, ThinkingTiming>();
const MAX_THINKING_TIMINGS = 500;

/** 会话结束时清空计时记录（键是 message.timestamp，只在当前进程内有效）。 */
export function resetThinkingTimings(): void {
	thinkingTimings.clear();
	resetRenderedLines();
}


/**
 * 按 pi 的分组方式收集思考片段：连续的 thinking 块合并为一段，
 * 空白片段会被剔除（与 AssistantMessageComponent 的行为一致）。
 * end 是这段在 content 里的结束下标，texts 是合并后的各段思考内容。
 *
 * 这里**不做 join**：预览只需要前几行，拼接整段文本会让每个 token 的重建
 * 变成 O(文本长度)，拼接结果交给 ThinkingPreviewView 惰性裁头部行。
 */
function collectThinkingRuns(
	message: ThinkingMessageLike | undefined,
): Array<{ end: number; texts: string[] }> {
	const content = message?.content;
	if (!Array.isArray(content)) return [];

	const runs: Array<{ end: number; texts: string[] }> = [];
	for (let i = 0; i < content.length; i++) {
		if (content[i]?.type !== "thinking") continue;
		let j = i;
		const texts: string[] = [];
		for (; j < content.length; j++) {
			const block = content[j];
			if (block?.type !== "thinking") break;
			const text = (block.thinking ?? "").trim();
			if (text) texts.push(text);
		}
		if (texts.length > 0) runs.push({ end: j - 1, texts });
		i = j - 1;
	}
	return runs;
}

function updateThinkingTiming(key: string, active: boolean, now: number): ThinkingTiming {
	let record = thinkingTimings.get(key);
	if (!record) {
		record = {};
		thinkingTimings.set(key, record);
		if (thinkingTimings.size > MAX_THINKING_TIMINGS) {
			// 优先淘汰已经结束的片段：删掉正在计时的会把它从 0 重新计时。
			let evicted = false;
			for (const [oldKey, oldRecord] of thinkingTimings) {
				if (oldRecord.endedAt === undefined && !oldRecord.unknown) continue;
				thinkingTimings.delete(oldKey);
				evicted = true;
				break;
			}
			// 全是"正在计时"的记录时（agent 中断会留下这种常驻记录），必须兜底删最早
			// 一条（Map 是插入序），否则 Map 会无限增长、而且每条都拖着 ThinkingPreviewView。
			if (!evicted) {
				const oldest = thinkingTimings.keys().next();
				if (!oldest.done) thinkingTimings.delete(oldest.value);
			}
		}
	}

	// 进程内从未观测到它活跃（历史重放）：没有可信耗时。
	if (!active && record.startedAt === undefined) {
		record.unknown = true;
		return record;
	}
	record.unknown = false;
	touchClock(record, active, now);
	return record;
}

/**
 * 折叠态的思考正文：用与工具面板相同的 `⎿` 连接线显示统一 4 行窗口。
 * 只画正文，标题由 `ThinkingHeaderView` 单独产出；外层 MouseRegion 的点击收起逻辑
 * 不受影响（它包住「标题 + 正文」整块）。
 */
/** 思考块的内容高度（行）：运行中看过程、完成后看尾部，都不超过这个数。 */
/** 统一块内容窗口总高 4：完成态提示 + 3 尾行；运行态尾 4。 */
const THINKING_TAIL_LINES = 4;
/** 尾窗只看最后两段思考、每段最多取这么多字符（避免每帧处理整条链）。 */
const THINKING_TAIL_TEXTS = 2;
const THINKING_TAIL_CHARS = 8 * 1024;

/** 取 text 的末尾 limit 个字符，并对齐到行首（丢掉半截的第一行）。
 * 底层用统一的 takeTail（C2）：字符模式 + 换行对齐。 */
function tailSlice(text: string, limit: number): string {
	return takeTail(text, { limit, unit: "chars", align: "line" });
}

class ThinkingBodyView extends CachedView {
	private texts: readonly string[];
	/** 计时记录（与工具面板共用 BlockClock）：标题里的耗时与扫光相位都由它算。 */
	private record: ThinkingTiming;
	/** 窗口内容快照（按 THINKING_REFRESH_MS 节拍更新）。 */
	private bodySlot = -1;
	private bodyText = "";
	/**
	 * 上一拍拼好的整段文本。
	 *
	 * 思考链要"取最后两段 + 各截尾部 + 用空行拼起来"，原来**每帧**都做一遍
	 * （`slice/map/join`，随后内容窗口又拆回行）。按刷新槽缓存后每 150ms
	 * 才拼一次，与快照节拍一致。
	 */
	private joinedSlot = -1;
	private joinedText = "";
	private joinedKey = "";
	/** updateContent 每次换文本时递增；避免运行中只改前一段却撞上同长度缓存。 */
	private contentRevision = 0;
	/** 末段文本 → 版本号：`cacheKey()` 每帧都会问，按字符串引用复用避免重复哈希。 */
	private versionText: string | undefined;
	private versionValue = 0;

	/** 内容版本号（等长改写也换号）；只在文本引用变化时重算。 */
	private versionFor(text: string): number {
		if (this.versionText !== text) {
			this.versionText = text;
			this.versionValue = textVersion(text);
		}
		return this.versionValue;
	}

	/** 这一拍要显示的整段文本（按节拍缓存拼接结果）。 */
	private joinedFor(parts: readonly string[], finished: boolean): string {
		const key = `${this.contentRevision}:${parts.length}:${finished ? 1 : 0}`;
		const slot = Math.floor(Date.now() / THINKING_REFRESH_MS);
		// 结束时**立即**用最新内容拼：同 slot 内的等长改写不会再等下一拍。
		// snapshot() 有同样的逃生口；这里以前没有，finished 时可能永远停在旧拼接
		// （cacheKey 进 "done" 后不再变化，没人再调 renderLines）。
		if (!finished && slot === this.joinedSlot && key === this.joinedKey) return this.joinedText;
		this.joinedSlot = slot;
		this.joinedKey = key;
		this.joinedText = parts.join("\n\n");
		return this.joinedText;
	}

	/** 取"这一拍"的文本快照（完成后立即对齐最新内容）。 */
	private snapshot(text: string, finished: boolean): string {
		const slot = Math.floor(Date.now() / THINKING_REFRESH_MS);
		if (finished || slot !== this.bodySlot || this.bodyText === "") {
			this.bodySlot = slot;
			this.bodyText = text;
		}
		return this.bodyText;
	}

	constructor(texts: readonly string[], record: ThinkingTiming) {
		super();
		this.texts = [...texts];
		this.record = record;
	}

	/**
	 * 就地更新内容：流式期间每个 token 都会重建内容，复用同一个实例可以
	 * 避免每次新建对象。
	 */
	update(texts: readonly string[], record: ThinkingTiming): void {
		if (this.record === record && sameStrings(this.texts, texts)) return;
		this.texts = [...texts];
		this.record = record;
		this.contentRevision += 1;
		this.invalidate();
	}

	/** 思考是否已经结束（结束态只剩标题 + 定格尾窗，点它展开全文）。 */
	private get finished(): boolean {
		return isThinkingFinished(this.record);
	}

	/**
	 * 缓存键：finished 状态 + 末段内容的版本号（+ 运行中的扫光相位）。
	 *
	 * 只用 `text.length` 的话，等长改写会撞键；内容版本号（`textVersion`）对任意
	 * 位置的等长改写都会换号。运行中的扫光相位本来每帧就变，所以流式时仍每帧重画。
	 */
	protected override cacheKey(now: number): string {
		const last = this.texts[this.texts.length - 1] ?? "";
		const finished = this.finished;
		const version = this.versionFor(last);
		// cacheKey() 必须是纯的：绝不能调用 snapshot()。
		//
		// snapshot() 会把“这一拍该显示的文本”写进 bodyText 并推进 bodySlot；
		// cacheKey 用 last、renderLines 用 joined，一旦在 cacheKey 里写入 last，
		// renderLines 在同一 slot 内就无法再用 joined 覆盖，运行中会只显示最后一段。
		// 内容变化由 update() 的 invalidate() 负责；运行中的扫光由 shimmerFrame 驱动。
		if (finished) return `${version}:done`;
		return `${version}:${shimmerFrame(this.record.startedAt, now)}`;
	}

	/**
	 * 尾窗（4 个 visual rows）：运行中取最新内容；完成态有隐藏时顶部提示 + 3 个尾部 visual rows。
	 * 正文一律唯一灰（不斜体；标题才用思考色）；顶部不再做“上暗下亮”的渐变，
	 * 因为色板只允许一个灰。
	 */
	protected renderLines(width: number): string[] {
		if (width < 6) return [];

		const lines: string[] = [];
		const finished = this.finished;

		// 与工具块同一口径：扣掉块缩进、连接符；运行中额外预留光标 1 列。
		const contentWidth = contentWidthOf(width, { extra: finished ? 0 : 1 });
		// 只取最后两段、每段再截尾部，避免每帧 join/wrap 整条思考链。
		const parts = this.texts
			.slice(-THINKING_TAIL_TEXTS)
			.map((text) => tailSlice(text, THINKING_TAIL_CHARS));
		// 按**可视行**取窗口：思考链常常是一整段没有换行，按源行取窗口会被折成
		// 几十行 → 高度一直变（那就是抖动）。内容按节拍取快照（见 snapshot()）。
		const joined = this.snapshot(this.joinedFor(parts, finished), finished);
		const window = contentWindowRows(joined, contentWidth, {
			running: !finished,
			maxRows: THINKING_TAIL_LINES,
			skipEmptyLines: true,
			hint: finished ? (hidden) => hiddenLinesHint(hidden) : undefined,
		});
		if (window.rows.length === 0 && window.hint === undefined) return lines;

		let firstLine = true;
		const emit = (segments: string[]): void => {
			if (segments.length === 0) return;
			segments.forEach((segment, index) => {
				const prefix = firstLine && index === 0 ? PREVIEW_CONNECTOR_FIRST : PREVIEW_CONNECTOR_REST;
				lines.push(`${UI_INDENT}${prefix}${segment}`);
			});
			firstLine = false;
		};

		// 提示行与正文都只用唯一灰，不叠加斜体；提示行不占 3 个尾部 visual rows。
		// **运行中不打提示**：内容还在增长，一个跳动的行数每帧都会闪（与工具/web 尾窗同一门槛）。
		if (window.hint !== undefined) {
			emit(wrapTextWithAnsi(`${sgr(PALETTE_MUTED)}${window.hint}${RESET_FG}`, contentWidth));
		}
		for (const row of window.rows) emit([`${sgr(PALETTE_MUTED)}${row}${RESET_FG}`]);
		// 静态光标（不闪）表示还在输出；完成后定格，不再有光标。
		//
		// 光标占 1 列：满宽的最后一行要先截掉 1 列再拼，否则整行变成 width+1，
		// `CachedView.render()` 的统一截断会把它连同正文末字一起换成 "…"
		// （普通工具窗口预留光标宽度；这里按行截，不改思考正文的折行）。
		if (!finished) {
			const last = lines.length - 1;
			const body = truncateToWidth(lines[last] ?? "", Math.max(0, width - 1), "");
			lines[last] = `${body}${sgr(PALETTE_MUTED)}▍${RESET_FG}`;
		}
		return lines;
	}
}

/** 思考是否已经结束（未知耗时 / 已定格都算）。折叠与展开共用同一判定。 */
function isThinkingFinished(record: ThinkingTiming): boolean {
	return record.unknown === true || record.endedAt !== undefined;
}

/**
 * 思考块标题：走共享块标题视图（`block-header.ts`），图标 +「思考 / 思考中…」+ 耗时。
 *
 * 标题只在这里产出一份，折叠/展开共用同一个实例（存在计时记录上），所以展开后
 * 仍是同一行标题、同一份耗时。类别色是思考色（`PALETTE_THINK`）。
 */
class ThinkingHeaderView extends BlockHeaderView {
	constructor(record: ThinkingTiming) {
		const finished = isThinkingFinished(record);
		super(
			{ icon: ICON_THINKING, label: finished ? "思考" : "思考中…", accent: PALETTE_THINK },
			() => ({
				clock: record.unknown ? undefined : clockText(record),
				lines: record.lines === undefined || record.lines <= 0 ? undefined : `${record.lines} 行`,
			}),
			{ running: !finished, startedAt: record.startedAt },
		);
	}

}

/** 取（按需重建）这一片思考的标题视图；只有“已结束”状态变化时才换实例。 */
function thinkingHeaderFor(record: ThinkingTiming): ThinkingHeaderView {
	const finished = isThinkingFinished(record);
	if (record.header === undefined || record.headerFinished !== finished) {
		record.header = new ThinkingHeaderView(record);
		record.headerFinished = finished;
	}
	return record.header;
}

/**
 * 思考块：标题 + 正文。折叠正文是统一 4 行窗口，展开正文是 pi 自己的 Markdown。
 * 两段都在 pi 的 MouseRegion 里面，所以点标题或点正文都能收起。
 */
class ThinkingBlockView implements Component {
	private readonly header: Component;
	private readonly body: Component;

	constructor(header: Component, body: Component) {
		this.header = header;
		this.body = body;
	}

	invalidate(): void {
		this.header.invalidate();
		this.body.invalidate?.();
	}

	render(width: number): string[] {
		return [...this.header.render(width), ...this.body.render(width)];
	}
}

/** 子组件能不能画（展开态的正文本体是 pi 的 Markdown；结构变了就跳过不包）。 */
function isRenderable(value: unknown): value is Component {
	return typeof (value as { render?: unknown } | null | undefined)?.render === "function";
}

/** 思考正文取消 pi Markdown 的默认斜体（保留 Markdown 里显式的强调语法）。 */
function disableDefaultItalic(component: Component): void {
	const markdown = component as Component & {
		defaultTextStyle?: { italic?: boolean };
		invalidate?: () => void;
	};
	if (markdown.defaultTextStyle?.italic !== true) return;
	markdown.defaultTextStyle.italic = false;
	markdown.invalidate?.();
}

/** 字符串数组逐项相等（思考链预览的复用判定，不拼字符串、不 join）。 */
function sameStrings(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

/**
 * 重建内容后：把每一个 thinking 块都换成「标题 + 正文」两段式（外层仍是 pi 的
 * MouseRegion，点哪都能收起）。
 *
 * - 折叠：正文换成带计时的统一 4 行窗口预览；
 * - 展开：正文保留 pi 自己的 Markdown，只在它上面加同一行标题。
 */
export function applyThinkingHeaders(
	instance: object,
	message: ThinkingMessageLike | undefined,
	isStreaming: boolean | undefined,
): void {
	const children = assistantContentContainer(instance)?.children;
	if (!children) return;

	const runs = collectThinkingRuns(message);
	if (runs.length === 0) return;

	// pi 在两种情况下会"少建一个 thinking child"：hidden 且标签为空、
	// 或该 run 的 thinking 文本全是空白。此时 children 与 runs 不再一一对应，
	// 继续按顺序改写会把计时/预览串到别的块上——宁可什么都不做。
	const thinkingChildren = children.filter((child) => child.child).length;
	if (thinkingChildren !== runs.length) return;

	const contentLength = message?.content?.length ?? 0;
	const timestamp = typeof message?.timestamp === "number" ? message.timestamp : 0;
	const overrides = assistantThinkingVisibilityOverrides(instance);

	let runIndex = 0;
	for (const child of children) {
		// children 里被 MouseRegion 包裹的才是 thinking 块。
		if (!child.child) continue;
		const run = runs[runIndex];
		if (!run) continue;

		const active = Boolean(isStreaming) && run.end === contentLength - 1;
		const record = updateThinkingTiming(`${timestamp}:${runIndex}`, active, Date.now());
		record.lines = run.texts.reduce((total, text) => total + text.split("\n").length, 0);
		// 与 pi 的判定完全一致：点击过的片段用覆盖值，其余跟随全局 hideThinkingBlock。
		// （本扩展只在用户未显式切换过时默认折叠，见 updateContent 补丁。）
		const hidden = overrides?.get(runIndex) ?? assistantHideThinkingBlock(instance);
		runIndex++;

		// 标题实例存在计时记录上：折叠/展开共用同一份，标题与耗时自然一致。
		const header = thinkingHeaderFor(record);
		if (hidden) {
			// 把 pi 的单行标签 Text 换成工具面板风格的尾窗视图。
			// 视图实例存在计时记录上复用：pi 每帧重建 children，实例重建会丢
			// 快照/渲染缓存（见 ThinkingTiming.view 的注释）。
			if (record.view === undefined) record.view = new ThinkingBodyView(run.texts, record);
			else record.view.update(run.texts, record);
			child.child = new ThinkingBlockView(header, record.view) as unknown as PiRuntimeChild;
		} else if (isRenderable(child.child)) {
			// 展开态：pi 的 Markdown 原样当正文，只在它上面加同一行标题；取消默认斜体。
			disableDefaultItalic(child.child);
			child.child = new ThinkingBlockView(header, child.child) as unknown as PiRuntimeChild;
		}
	}
}

