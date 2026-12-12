/**
 * 文本层：耗时/用量格式化、折叠预览算法、上下文占用缓存、文本归一与缓
 * 存工具。
 *
 * 依赖 `ansi.ts`（清洗）、`theme.ts`（连接符、颜色）、`motion.ts`（扫光）、
 * `pi-shapes.ts`（外部契约类型）与 pi-tui 的宽度/换行工具。
 */

import {
	moreLinesNoun,
	collapsePreviewLines,
} from "./text-preview.ts";
import { resolveKeyHint } from "./pi-shapes.ts";
import type {
	ContextUsageLike,
	UsageLike,
	KeyHintFn,
} from "./pi-shapes.ts";
import { cleanText } from "./ansi.ts";
import {
	Text,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { keyHint } from "@earendil-works/pi-coding-agent";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	BOLD_OFF,
	BOLD_ON,
	ICON_CLOCK,
	PANEL_PREVIEW_LINES,
	RESET_FG,
	sgr,
	PREVIEW_CONNECTOR_FIRST,
	PREVIEW_CONNECTOR_REST,
	PREVIEW_CONNECTOR_WIDTH,
	UI_INDENT,
} from "./theme.ts";
import { shimmerText } from "./motion.ts";
import type { Rgb, ThemeLike } from "./theme.ts";


// ---- 三、共享工具（计时 / 上下文 / 文本 / 预览格式化 / 缓存基类） ------


/**
 * 所有“有生命周期”的块共用的计时状态：只存时间戳，耗时在渲染时现算。
 *
 * 思考块、工具面板、`!` 内联命令都用这一套：块一出现就开始计时、结束就地
 * 定格、块本身不持有任何定时器（帧由 pi 已有的渲染节拍提供，见文件头）。
 */
export interface BlockClock {
	startedAt?: number;
	endedAt?: number;
}

/** 面板计时状态（各面板的附加字段由子接口补上）。 */
export type TimerState = BlockClock;

export function getTimerState(context: { state: unknown }): TimerState {
	if (!context.state || typeof context.state !== "object") {
		context.state = {};
	}
	return context.state as TimerState;
}

// ---- 上下文占用（信息条 + 状态栏共用一份） --------------------------------


/**
 * `ctx.getContextUsage()` 每次都会重建整个会话投影（O(会话规模)），而信息条和
 * 状态栏在同一个 message_end 上各要一次。这里按「会话 + 分支锚点 + 模型」缓存：
 * 条目追加、切分支、compaction、换模型都会改变 key，因此缓存不会过期。
 */
let contextUsageCache: { key: string; value: ContextUsageLike } | undefined;

export function contextUsageCached(ctx: ExtensionContext): ContextUsageLike {
	const manager = ctx.sessionManager;
	const key = `${manager.getSessionId()}\u0000${manager.getLeafId() ?? ""}\u0000${ctx.model?.provider ?? ""}/${ctx.model?.id ?? ""}`;
	if (contextUsageCache?.key === key) return contextUsageCache.value;
	const value = ctx.getContextUsage();
	contextUsageCache = { key, value };
	return value;
}

/**
 * 扩展状态文本缓存（`ctx.ui.setStatus()` 的内容）。
 *
 * 基线存的是**插入序**（每次 update 都拿新的一批和上一批逐项比），排序只作用于
 * 输出用的副本。早期实现把同一个数组存进基线再就地 `sort()`，于是下一帧拿
 * "插入序"跟"字母序"比永远不相等 → 每帧都重排序 + 跑两遍正则（20fps 空转）。
 */
export class ExtensionStatusText {
	private entries: Array<[string, string]> = [];
	private text = "";
	/** 真正重算的次数（测试用来确认缓存命中）。 */
	updates = 0;

	update(statuses: ReadonlyMap<string, string>): string {
		const previous = this.entries;
		let changed = previous.length !== statuses.size;
		let index = 0;
		for (const [key, value] of statuses) {
			const old = previous[index++];
			if (!changed && (old === undefined || old[0] !== key || old[1] !== value)) changed = true;
		}
		if (!changed) return this.text;

		// 确认变化后才建新数组/元组：没变时每帧零分配。
		const entries: Array<[string, string]> = [];
		for (const [key, value] of statuses) entries.push([key, value]);

		// 缓存基线保持"插入序"（下一次就按插入序比对），排序只作用于输出用的副本。
		this.entries = entries;
		this.updates += 1;
		this.text = [...entries]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([, value]) => value.replace(/[\r\n\t]+/g, " ").replace(/ +/g, " ").trim())
			.join(" ");
		return this.text;
	}
}

/** 会话结束/切换时丢掉缓存（新会话的 leaf id 虽然不会撞，但没必要留着）。 */
export function resetContextUsageCache(): void {
	contextUsageCache = undefined;
}


/** 一条消息的 prompt 总量（含缓存读写）；信息条与状态栏共用同一口径。 */
export function promptTokens(usage: UsageLike | undefined): number {
	return usage ? (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) : 0;
}

/**
 * 缓存命中率（%）：`cacheRead / (input + cacheRead + cacheWrite)`。
 *
 * 没有缓存读写（cacheRead/cacheWrite 都为 0）或 prompt 为 0 时返回 undefined
 * （显示 `--`，不误报 0%）。session-stats 与 subagent-data 共用同一口径，
 * 别在两处各写一遍公式。
 */
export function cacheHitRateFromTotals(
	input: number,
	cacheRead: number,
	cacheWrite: number,
): number | undefined {
	const prompt = input + cacheRead + cacheWrite;
	if (prompt <= 0 || (cacheRead === 0 && cacheWrite === 0)) return undefined;
	return (cacheRead / prompt) * 100;
}



/**
 * 面板/信息条共用的耗时格式：1.5s、2 m 48 s、1 h 2 m 3 s。
 * 单位字母两侧留空格——宽字形的 m/h 紧贴数字会显得挤。
 */
export function formatDuration(ms: number): string {
	const seconds = Math.max(0, ms) / 1000;
	// 先按一位小数舍入再判断 60s：59.96s 不能显示成 "60.0s"。
	const rounded = Math.round(seconds * 10) / 10;
	if (rounded < 60) return `${rounded.toFixed(1)}s`;

	const totalSeconds = Math.round(seconds);
	const minutes = Math.floor(totalSeconds / 60);
	const remainder = totalSeconds % 60;
	if (minutes < 60) return `${minutes} m ${remainder} s`;
	return `${Math.floor(minutes / 60)} h ${minutes % 60} m ${remainder} s`;
}

/** 只有日期：`2026年11月19日`（无效时间返回 `--`）。 */
export function formatDateOnly(ms: number | undefined): string {
	const date = validDate(ms);
	if (date === undefined) return "--";
	const pad = (value: number): string => String(value).padStart(2, "0");
	return `${date.getFullYear()}年${pad(date.getMonth() + 1)}月${pad(date.getDate())}日`;
}

/** 只有时刻：`10时00分00秒`（无效时间返回 `--`）。 */
export function formatTimeOnly(ms: number | undefined): string {
	const date = validDate(ms);
	if (date === undefined) return "--";
	const pad = (value: number): string => String(value).padStart(2, "0");
	return `${pad(date.getHours())}时${pad(date.getMinutes())}分${pad(date.getSeconds())}秒`;
}

/** 有效时间 → Date；否则 undefined（统一在这里挡掉 0 / NaN / 畸形值）。 */
function validDate(ms: number | undefined): Date | undefined {
	if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return undefined;
	const date = new Date(ms);
	return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * 块耗时的基础格式：不足 1 秒用毫秒（read/write/edit 这类本机工具通常
 * 只有几毫秒到几十毫秒，用一位小数秒会永远显示 0.0s），其余交给
 * formatDuration。信息条仍用 formatDuration，不受影响。
 */
export function formatPanelDuration(ms: number): string {
	const clamped = Math.max(0, ms);
	return clamped < 1000 ? `${Math.round(clamped)}ms` : formatDuration(clamped);
}

/**
 * 活跃打点（幂等）：active 时记开始时间，不 active 时定格结束时间。
 * 反复调用不会推迟开始时间，也不会覆盖已定格的结束时间。
 */
export function touchClock(clock: BlockClock, active: boolean, now = Date.now()): void {
	if (active) {
		if (clock.startedAt === undefined) {
			clock.startedAt = now;
			clock.endedAt = undefined;
		}
		return;
	}
	if (clock.startedAt !== undefined) clock.endedAt ??= now;
}

/** 块耗时（毫秒）：活跃块现算，结束块定格；没有计时数据时返回 undefined。 */
export function clockElapsedMs(clock: BlockClock, now = Date.now()): number | undefined {
	if (clock.startedAt === undefined) return undefined;
	return (clock.endedAt ?? now) - clock.startedAt;
}

/** 块耗时文案（统一格式：17ms / 1.2s / 2 m 48 s）；没有数据时返回 undefined。 */
export function clockText(clock: BlockClock, now = Date.now()): string | undefined {
	const ms = clockElapsedMs(clock, now);
	return ms === undefined ? undefined : formatPanelDuration(ms);
}

/**
 * `!` 命令的耗时文案。
 *
 * 回放历史 `!` 命令时，pi 会「构造（status=running）→ appendOutput → setComplete」
 * 一口气跑完，时钟只跨一个事件循环（0~几 ms）。真实命令不可能一帧内跑完，
 * 所以低于一帧阈值就当作没有可信计时，不伪造 `0ms`（与历史工具块同一口径）。
 */
export const MIN_EXEC_CLOCK_MS = 16;
export function execClockText(clock: BlockClock | undefined): string | undefined {
	if (!clock) return undefined;
	const ms = clockElapsedMs(clock);
	if (ms === undefined) return undefined;
	if (clock.endedAt !== undefined && ms < MIN_EXEC_CLOCK_MS) return undefined;
	return formatPanelDuration(ms);
}

/**
 * 「运行中的标题」：图标 + 文案 + 行尾 `⏱ 耗时`，**整行一起扫光**。
 *
 * 压缩块与它的输入框指示共用这一份，保证两处的配色与动画完全一致
 * （耗时也在扫光带里，不再是"贴在旁边的一截灰字"）。
 * 首帧（<16ms）先不拼耗时，避免闪一下 "0ms"。
 */
export function liveTitle(
	icon: string,
	label: string,
	accent: Rgb,
	startedAt: number | undefined,
	elapsedMs: number,
): string {
	// 首帧（<MIN_EXEC_CLOCK_MS）不拼耗时，与 liveClockText 同一阈值。
	return blockTitle({
		icon,
		label,
		accent,
		running: true,
		startedAt,
		extras: [elapsedMs < MIN_EXEC_CLOCK_MS ? undefined : `${ICON_CLOCK} ${formatPanelDuration(elapsedMs)}`],
	});
}

/**
 * 统一的块标题：`图标 文案 · extra1 · extra2`。
 *
 * C1：以前压缩指示 / 工具面板 / 思考块 / 摘要块 / 子代理块各写一份"图标+标题+时钟+扫光"，
 * 视觉一致性靠人工同步。这里统一成一份：running 时整行扫光（需 startedAt），否则 accent 平色。
 * 状态标记等特殊尾部由调用方拼在返回值后面（见 subagent-data 的 titleWithMark）。
 */
interface BlockTitleSpec {
	/** 前缀图标；"" 或 undefined 表示不带。 */
	icon?: string;
	label: string;
	accent: Rgb;
	/** 追加在 label 后的 ` · X` 片段；undefined/"" 跳过。 */
	extras?: (string | undefined)[];
	/** running 时整行扫光；否则 accent 平色。 */
	running: boolean;
	startedAt?: number;
}
export function blockTitle(spec: BlockTitleSpec): string {
	const prefix = spec.icon ? `${spec.icon} ` : "";
	const extras = (spec.extras ?? []).filter((x): x is string => x !== undefined && x !== "");
	const plain = `${prefix}${spec.label}${extras.map((x) => ` · ${x}`).join("")}`;
	return spec.running
		? `${BOLD_ON}${shimmerText(plain, spec.accent, spec.startedAt)}${BOLD_OFF}${RESET_FG}`
		: `${sgr(spec.accent)}${BOLD_ON}${plain}${BOLD_OFF}${RESET_FG}`;
}

/**
 * 首帧阈值：块刚出现时（0~几 ms）不显示耗时，避免闪一下 "0ms"。
 *
 * 三个地方共用：`liveClockText`（子代理/面板）、`execClockText`（`!` 命令）、
 * `liveTitle`（压缩/摘要指示）。**只对"还没结束"的块生效**——结束后的 3ms 是真实
 * 耗时，应该显示。
 */
export function shouldHideEarlyMs(clock: BlockClock, ms: number): boolean {
	return clock.endedAt === undefined && ms < MIN_EXEC_CLOCK_MS;
}

/**
 * 「活着的块」的耗时文案：运行中首帧（0~几 ms）不显示。
 *
 * 计时口径是"块一出现就开始"，所以首帧 elapsed 必然是 0ms；直接显示会闪一下
 * "0ms" 再跳到真实值。子代理块与 `!` 命令框都走这一份，别各写一套。
 * 结束后照常显示（3ms 这种本机工具的真实耗时有意义）。
 */
export function liveClockText(clock: BlockClock | undefined, now = Date.now()): string | undefined {
	if (clock === undefined) return undefined;
	const ms = clockElapsedMs(clock, now);
	if (ms === undefined) return undefined;
	if (shouldHideEarlyMs(clock, ms)) return undefined;
	return formatPanelDuration(ms);
}

/** 去掉 "1.0M" 这种多余的 ".0"。 */
export function trimZero(text: string): string {
	return text.replace(/\.0([kM])$/, "$1");
}

/** token 数缩写：3.2k、45k、1.2M。 */
export function formatTokens(count: number): string {
	if (count < 1000) return String(Math.round(count));
	if (count < 10_000) return trimZero(`${(count / 1000).toFixed(1)}k`);
	if (count < 1_000_000) {
		const k = Math.round(count / 1000);
		// 999,999 不能显示成 "1000k"。
		return k >= 1000 ? "1M" : `${k}k`;
	}
	if (count < 10_000_000) return trimZero(`${(count / 1_000_000).toFixed(1)}M`);
	return `${Math.round(count / 1_000_000)}M`;
}


/**
 * 余弦波：0 → 1 → 0（输入相位 0~1）。
 *
 * 信息条速度档的呼吸和输入框呼吸文案都从同一个基元出发，避免两处各写一遍
 * `0.5 - 0.5 * Math.cos(...)`。
 */
export function cosWave(phase: number): number {
	return 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
}

/** resultOutput 的按对象缓存：key 用 content 数组。除了引用，还校验**文本总长度**
 * ——partial 流式时 pi 可能在同一个数组上原地追加文本，只按引用命中会永久停在第 1 帧。 */
const outputCache = new WeakMap<object, { len: number; text: string }>();

/** content 里所有 text 部分的字符数之和（O(part)，不复制正文）。 */
function contentTextLength(content: Array<{ type: string; text?: string }>): number {
	let len = 0;
	for (const part of content) if (part.type === "text") len += (part.text?.length ?? 0) + 1;
	return len;
}

/** 工具结果的文本输出（合并 text 部分 + 清洗）。 */
export function resultOutput(result: { content: Array<{ type: string; text?: string }> }): string {
	const cacheKey = result.content;
	const len = contentTextLength(result.content);
	const cached = outputCache.get(cacheKey);
	// 长度对不上说明同一数组被原地追加/改写（partial 流式）→ 重算，避免冻屏。
	if (cached !== undefined && cached.len === len) return cached.text;
	const text = cleanText(
		result.content
			.filter((part) => part.type === "text")
			.map((part) => part.text ?? "")
			.join("\n"),
	).trim();
	outputCache.set(cacheKey, { len, text });
	return text;
}

function getTextComponent(context: { lastComponent: unknown }): Text {
	return context.lastComponent instanceof Text ? context.lastComponent : new Text("", 0, 0);
}

export function setText(context: { lastComponent: unknown }, text: string): Text {
	const component = getTextComponent(context);
	component.setText(text);
	return component;
}

/**
 * 把一行精确对齐到 width：超宽截断（不带省略号）、不足补空格。
 *
 * 状态栏（`fitLine`）与信息面板（`padTo`）原本各有一份等价实现，合并到这里。
 */
export function fitToWidth(line: string, width: number): string {
	const current = visibleWidth(line);
	if (current === width) return line;
	const fitted = current > width ? truncateToWidth(line, width, "") : line;
	const fittedWidth = visibleWidth(fitted);
	return fittedWidth < width ? fitted + " ".repeat(width - fittedWidth) : fitted;
}

/** 有界 Map 的 LRU 读取：命中就把该键挪到队尾（最近使用）。 */
export function lruGet<K, V>(map: Map<K, V>, key: K): V | undefined {
	if (!map.has(key)) return undefined;
	const value = map.get(key) as V;
	map.delete(key);
	map.set(key, value);
	return value;
}

/** 有界 Map 的 LRU 写入：超容量删最旧一条（真 LRU），而不是整表清空。 */
export function lruSet<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
	map.set(key, value);
	while (map.size > max) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		map.delete(oldest as K);
	}
}

/**
 * 按宽度截断，且保证省略号之后仍然恢复加粗。
 * `truncateToWidth` 的 ANSI 路径会返回 `prefix + \x1b[0m + ... + \x1b[0m`，
 * 中间的 reset 会把 chromeLine 的 BOLD_ON 关掉。
 */
export function truncateBold(text: string, width: number): string {
	if (visibleWidth(text) <= width) return text;
	if (width <= 3) return truncateToWidth(text, width, "...");
	return `${truncateToWidth(text, width - 3, "")}${BOLD_ON}...`;
}

/** `⎿` 连接符行拼装的选项。 */
interface ConnectorLineOptions {
	/** 终端可用宽度（外层组件的 width）。 */
	width: number;
	/** 块缩进，默认 UI_INDENT。 */
	indent?: string;
	/** 连接符前的额外嵌套前缀（子代理块用）。 */
	nest?: string;
	/** 首行前缀，默认 PREVIEW_CONNECTOR_FIRST。 */
	first?: string;
	/** 续行前缀，默认 PREVIEW_CONNECTOR_REST。 */
	rest?: string;
	/** 续行在 rest 之后额外挂的等宽前缀（任务引号 hang）。 */
	hang?: string;
	/** 显式内容宽度；默认 width - indent - nest - rest - hang。 */
	contentWidth?: number;
	/** true：按宽度换行；false：按宽度截断。默认换行。 */
	wrap?: boolean;
	/** 截断时的省略号，默认 "…"。 */
	ellipsis?: string;
	/** 首行是否使用 first；false 时所有行都用 rest。 */
	useFirst?: boolean;
	/** 在换行/截断前对整条源行着色。 */
	style?: (line: string) => string;
	/** 在换行/截断后对每个 segment 着色。 */
	styleSegment?: (segment: string, first: boolean) => string;
}

/**
 * 把一段文本铺成「首行 ⎿ / 续行等宽前缀」的行。
 *
 * 工具面板、思考块、技能横幅、子代理块、摘要块都在做同一件事：先扣掉缩进和
 * 连接符宽度，再按剩余宽度 wrap/truncate，最后拼前缀。抽在这里，各处只传
 * 自己的前缀、宽度预算和着色函数。
 */
export function connectorLines(
	source: string | readonly string[],
	options: ConnectorLineOptions,
): string[] {
	const {
		width,
		indent = UI_INDENT,
		nest = "",
		first = PREVIEW_CONNECTOR_FIRST,
		rest = PREVIEW_CONNECTOR_REST,
		hang = "",
		wrap = true,
		ellipsis = "…",
		useFirst = true,
		style,
		styleSegment,
	} = options;
	const bodyPrefix = `${indent}${nest}`;
	const contentWidth = options.contentWidth ?? Math.max(
		1,
		width - visibleWidth(bodyPrefix) - visibleWidth(rest) - visibleWidth(hang),
	);
	const sourceLines = typeof source === "string" ? source.split("\n") : source;
	const lines: string[] = [];
	let firstLine = true;
	for (const sourceLine of sourceLines) {
		const styled = style ? style(sourceLine) : sourceLine;
		const segments = wrap
			? wrapTextWithAnsi(styled, contentWidth)
			: [truncateToWidth(styled, contentWidth, ellipsis)];
		for (const segment of segments) {
			const prefix = firstLine && useFirst ? first : rest + hang;
			const text = styleSegment ? styleSegment(segment, firstLine) : segment;
			lines.push(`${bodyPrefix}${prefix}${text}`);
			firstLine = false;
		}
	}
	return lines;
}

/** 执行中的第二行（各面板共用）。 */
export function runningLine(theme: ThemeLike): string {
	return `${theme.fg("dim", PREVIEW_CONNECTOR_FIRST)}${theme.fg("text", "执行中...")}`;
}

/** `⎿` 连接的折叠预览格式化（bash/read/write/edit/grep/find/powershell 共用）。 */
export function formatIndentedPreview(
	sourceLines: string[],
	expanded: boolean,
	isError: boolean,
	theme: ThemeLike,
	width: number,
	options: {
		emptyLabel?: string;
		colorize?: (line: string) => string;
		keyHint?: KeyHintFn;
	} = {},
): string[] {
	const firstPrefix = PREVIEW_CONNECTOR_FIRST;
	const nextPrefix = PREVIEW_CONNECTOR_REST;
	const contentWidth = Math.max(1, width - PREVIEW_CONNECTOR_WIDTH);

	if (!sourceLines.some((line) => line.trim())) {
		const label = theme.fg(
			isError ? "error" : "muted",
			isError ? "执行失败" : (options.emptyLabel ?? "(无输出)"),
		);
		return wrapTextWithAnsi(label, contentWidth).map(
			(segment, index) => `${index === 0 ? firstPrefix : nextPrefix}${segment}`,
		);
	}

	const style = isError
		? (line: string) => theme.fg("error", line)
		: options.colorize
			? options.colorize
			: (line: string) => theme.fg("text", line);
	const withPrefix = (segments: readonly string[]): string[] =>
		segments.map((segment, index) => `${index === 0 ? firstPrefix : nextPrefix}${segment}`);

	if (expanded) {
		// 展开态：全部显示，不计数。
		const visualLines: string[] = [];
		for (const line of sourceLines) {
			visualLines.push(...wrapTextWithAnsi(style(line), contentWidth));
		}
		return withPrefix(visualLines);
	}

	// 折叠态：收满 PANEL_PREVIEW_LINES 行即停，剩余按源行数计（见 collapsePreviewLines）。
	const { lines, remaining } = collapsePreviewLines(
		sourceLines,
		PANEL_PREVIEW_LINES,
		contentWidth,
		style,
	);
	const visibleLines = withPrefix(lines);
	if (remaining > 0) {
		const hint =
			`${theme.fg("muted", `... (${remaining} more ${moreLinesNoun(remaining)}, `)}` +
			`${resolveKeyHint(options.keyHint)("app.tools.expand", "to expand")}` +
			`${theme.fg("muted", ")")}`;
		for (const segment of wrapTextWithAnsi(hint, contentWidth)) {
			visibleLines.push(`${nextPrefix}${segment}`);
		}
	}

	return visibleLines;
}
