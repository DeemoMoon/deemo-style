/**
 * 思考块：计时记录、折叠态预览（⎿ + 12 行尾窗）、标题（思考中... / 思考）。
 *
 * pi 的思考块是「单行标签 + 被 MouseRegion 包住的正文」；这里把标签换成带计时的
 * 标题、把折叠态正文换成统一视觉的预览。补丁本体（何时调用）在 `assistant.ts`。
 */

import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
	THINKING_REFRESH_MS,
	shimmerFrame,
} from "./motion.ts";
import {
	CachedView,
	tailWindow,
} from "./tail.ts";
import {
	blockTitle,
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
	ICON_CLOCK,
	ICON_THINKING,
	PREVIEW_CONNECTOR_FIRST,
	MUTED,
	RESET_FG,
	THINKING_YELLOW_RGB,
	DIM_GRAY,
	PREVIEW_CONNECTOR_WIDTH,
	PREVIEW_CONNECTOR_REST,
} from "./theme.ts";
import { resetRenderedLines } from "./render-stats.ts";

/**
 * 本模块只碰 pi 组件上的这几个字段；完整的运行时形状（`RuntimePrototype`）留在
 * `assistant.ts`，反向 import 会成环。
 */
export interface ThinkingHost {
	contentContainer?: { children?: readonly ThinkingChild[] };
	thinkingVisibilityOverrides?: Map<number, boolean>;
	hideThinkingBlock?: boolean;
}
export interface ThinkingChild {
	child?: unknown;
}
export interface ThinkingMessageLike {
	content?: readonly { type?: string; thinking?: string }[];
	timestamp?: unknown;
}

interface ThinkingTiming extends BlockClock {
	unknown?: boolean;
	/**
	 * 折叠态预览视图：跨 updateContent 复用。
	 *
	 * pi 每次 updateContent 都把 children 整个重建，`child.child` 是新的 Text；
	 * 如果这里也新建视图，快照/渲染缓存全部每帧清零——
	 * 表现就是末行一直闪烁、小窗口一直被重排（视觉上"抖"）。
	 */
	view?: ThinkingPreviewView;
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
 * 折叠态的思考预览组件：第一行标题（图标 + 思考中 + 耗时），
 * 随后用与工具面板相同的 `⎿` 连接线显示思考链的前几行。
 * 替换 pi 折叠态的单行标签组件使用；外层 MouseRegion 的点击展开逻辑不受影响。
 */
/** 思考块的内容高度（行）：运行中看过程、完成后看尾部，都不超过这个数。 */
const THINKING_TAIL_LINES = 12;
/** 尾窗只看最后两段思考、每段最多取这么多字符（避免每帧处理整条链）。 */
const THINKING_TAIL_TEXTS = 2;
const THINKING_TAIL_CHARS = 8 * 1024;

/** 取 text 的末尾 limit 个字符，并对齐到行首（丢掉半截的第一行）。
 * 底层用统一的 takeTail（C2）：字符模式 + 换行对齐。 */
function tailSlice(text: string, limit: number): string {
	return takeTail(text, { limit, unit: "chars", align: "line" });
}

class ThinkingPreviewView extends CachedView {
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
	 * （`slice/map/join`，随后 `tailWindow` 又拆回行）。按刷新槽缓存后每 150ms
	 * 才拼一次，与快照节拍一致。
	 */
	private joinedSlot = -1;
	private joinedText = "";
	private joinedKey = "";

	/** 这一拍要显示的整段文本（按节拍缓存拼接结果）。 */
	private joinedFor(parts: readonly string[], finished: boolean): string {
		const key = `${parts.length}:${parts[0]?.length ?? 0}:${parts[1]?.length ?? 0}`;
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
		this.texts = texts;
		this.record = record;
	}

	/**
	 * 就地更新内容：流式期间每个 token 都会重建内容，复用同一个实例可以
	 * 避免每次新建对象。
	 */
	update(texts: readonly string[], record: ThinkingTiming): void {
		if (this.record === record && sameStrings(this.texts, texts)) return;
		this.texts = texts;
		this.record = record;
		this.invalidate();
	}

	/** 思考是否已经结束（结束态只留标题一行，点它展开全文）。 */
	private get finished(): boolean {
		return this.record.unknown === true || this.record.endedAt !== undefined;
	}

	/**
	 * 缓存键：finished 状态 + 快照末段长度（+ 运行中的扫光相位）。
	 *
	 * 流式中标题的耗时/扫光和内容都在变，每帧都要重画；结束后标题定型、
	 * 只留一行，缓存重新生效。
	 */
	protected override cacheKey(now: number): string {
		const last = this.texts[this.texts.length - 1] ?? "";
		const finished = this.finished;
		// cacheKey() 必须是纯的：绝不能调用 snapshot()。
		//
		// snapshot() 会把“这一拍该显示的文本”写进 bodyText 并推进 bodySlot；
		// cacheKey 用 last、renderLines 用 joined，一旦在 cacheKey 里写入 last，
		// renderLines 在同一 slot 内就无法再用 joined 覆盖，运行中会只显示最后一段。
		// 内容变化由 update() 的 invalidate() 负责；运行中的扫光由 shimmerFrame 驱动。
		if (finished) return `${last.length}:done`;
		return `${last.length}:${shimmerFrame(this.record.startedAt, now)}`;
	}

	/**
	 * 尾窗（12 行）：运行中与完成后都定格在同一位置；只显示最新内容，
	 * 顶部一行 dim、其余 muted（终端做不了纵向渐变，按行分档就能读出"在往上流"）。
	 */
	protected renderLines(width: number): string[] {
		const header = thinkingHeader(this.record);
		if (width < 6) return [truncateToWidth(header, Math.max(0, width), "…")];

		const lines: string[] = [truncateToWidth(header, width, "…")];
		const finished = this.finished;

		const contentWidth = Math.max(1, width - PREVIEW_CONNECTOR_WIDTH);
		// 只取最后两段、每段再截尾部，避免每帧 join/wrap 整条思考链。
		const parts = this.texts
			.slice(-THINKING_TAIL_TEXTS)
			.map((text) => tailSlice(text, THINKING_TAIL_CHARS));
		// 按**可视行**取窗口：思考链常常是一整段没有换行，按源行取窗口会被折成
		// 几十行 → 高度一直变（那就是抖动）。内容按节拍取快照（见 snapshot()）。
		const joined = this.snapshot(this.joinedFor(parts, finished), finished);
		const { rows, more } = tailWindow(joined, THINKING_TAIL_LINES, contentWidth);
		if (rows.length === 0 && !more) return lines;

		let firstLine = true;
		const emit = (segments: string[]): void => {
			if (segments.length === 0) return;
			segments.forEach((segment, index) => {
				const prefix = firstLine && index === 0 ? PREVIEW_CONNECTOR_FIRST : PREVIEW_CONNECTOR_REST;
				lines.push(`${prefix}${segment}`);
			});
			firstLine = false;
		};

		if (more) emit(wrapTextWithAnsi(`${MUTED}… 上面还有内容${RESET_FG}`, contentWidth));
		const total = rows.length;
		rows.forEach((row, index) => {
			// 顶部一行最暗，越往下越亮
			const styled = index === 0 && total > 1 ? `${DIM_GRAY}${row}${RESET_FG}` : `${MUTED}${row}${RESET_FG}`;
			emit([styled]);
		});
		// 静态光标（不闪）表示还在输出；完成后定格，不再有光标。
		//
		// 光标占 1 列：满宽的最后一行要先截掉 1 列再拼，否则整行变成 width+1，
		// `CachedView.render()` 的统一截断会把它连同正文末字一起换成 "…"
		// （`LiveTailView` 用 reserveCursor 预留列宽，这里按行截更省事、不改排版）。
		if (!finished) {
			const last = lines.length - 1;
			const body = truncateToWidth(lines[last] ?? "", Math.max(0, width - 1), "");
			lines[last] = `${body}${DIM_GRAY}▍${RESET_FG}`;
		}
		return lines;
	}
}

/**
 * 折叠时的整行标题：思考中... · 0.7s（结束后标签变为"思考"）。
 */
/** 斜体复位（思考标签前面带上，抵消 pi 对 thinking 文本的斜体设置）。 */
const ITALIC_OFF = "\x1b[23m";

function thinkingHeader(record: ThinkingTiming): string {
	const finished = record.unknown || record.endedAt !== undefined;
	const elapsed = record.unknown ? undefined : clockText(record);
	// 图标 + 「思考/思考中...」+ 时钟 + 耗时；思考中整行扫光。统一走 blockTitle（C1）。
	const title = blockTitle({
		icon: ICON_THINKING,
		label: finished ? "思考" : "思考中...",
		accent: THINKING_YELLOW_RGB,
		running: !finished,
		startedAt: record.startedAt,
		extras: [elapsed === undefined ? undefined : `${ICON_CLOCK} ${elapsed}`],
	});
	// 思考标签前面带斜体复位，抵消 pi 对 thinking 文本的斜体设置。
	return `${ITALIC_OFF}${title}`;
}

/** 字符串数组逐项相等（思考链预览的复用判定，不拼字符串、不 join）。 */
function sameStrings(a: readonly string[], b: readonly string[]): boolean {
	if (a === b) return true;
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

/**
 * 重建内容后：把折叠态的 thinking 标签换成带计时的自定义标题 + ⎿ 思考链预览。
 * children 里被 MouseRegion 包裹的才是 thinking；展开态（用户点击或全局设为显示）
 * 保留 pi 自己的 Markdown。
 */
export function applyThinkingHeaders(
	instance: ThinkingHost,
	message: ThinkingMessageLike | undefined,
	isStreaming: boolean | undefined,
): void {
	const children = instance.contentContainer?.children;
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
	const overrides = instance.thinkingVisibilityOverrides;

	let runIndex = 0;
	for (const child of children) {
		// children 里被 MouseRegion 包裹的才是 thinking 块。
		if (!child.child) continue;
		const run = runs[runIndex];
		if (!run) continue;

		const active = Boolean(isStreaming) && run.end === contentLength - 1;
		const record = updateThinkingTiming(`${timestamp}:${runIndex}`, active, Date.now());
		// 与 pi 的判定完全一致：点击过的片段用覆盖值，其余跟随全局 hideThinkingBlock。
		// （本扩展只在用户未显式切换过时默认折叠，见 updateContent 补丁。）
		const hidden = overrides?.get(runIndex) ?? Boolean(instance.hideThinkingBlock);
		runIndex++;

		if (hidden) {
			// 把 pi 的单行标签 Text 换成工具面板风格的预览组件；
			// 外层 MouseRegion 的点击展开行为（pi 自己的 onMouse）保持不变。
			// 视图实例存在计时记录上复用：pi 每帧重建 children，实例重建会丢
			// 快照/渲染缓存（见 ThinkingTiming.view 的注释）。
			if (record.view === undefined) record.view = new ThinkingPreviewView(run.texts, record);
			else record.view.update(run.texts, record);
			child.child = record.view as unknown as ThinkingChild["child"];
		}
	}
}

