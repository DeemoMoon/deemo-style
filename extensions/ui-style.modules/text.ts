/**
 * 文本层（剩下的部分）：数字与时长格式化、token 缩写、上下文占用缓存、
 * 工具输出取文本、宽度与 LRU 工具、pi-tui 文本组件的兜底获取。
 *
 * 拆出去的三块：预览与取尾 → `text-preview.ts`、块时钟 → `block-clock.ts`、
 * ⎿ 连接符拼行 → `connector-text.ts`。
 */

import type {
	ContextUsageLike,
	UsageLike,
} from "./pi-shapes.ts";
import { cleanText } from "./ansi.ts";
import { Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	BOLD_ON,
} from "./theme.ts";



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

/** token 数字 + 单位（面板里统一写法）。 */
export function tokText(count: number): string {
	return `${formatTokens(count)} tok`;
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

/** resultOutput 的按对象缓存：key 用 content 数组。
 * 缓存项保留 text part 的对象、类型与文本快照，既能识别原地追加，也能识别
 * 不改变长度的原地改写；命中路径仍只遍历 parts，不复制正文。 */
type OutputCacheEntry = {
	parts: readonly object[];
	types: readonly string[];
	texts: readonly string[];
	text: string;
};
const outputCache = new WeakMap<object, OutputCacheEntry>();

function outputCacheMatches(
	cached: OutputCacheEntry,
	content: Array<{ type: string; text?: string }>,
): boolean {
	if (cached.parts.length !== content.length) return false;
	for (let i = 0; i < content.length; i += 1) {
		const part = content[i]!;
		if (
			cached.parts[i] !== part ||
			cached.types[i] !== part.type ||
			cached.texts[i] !== (part.text ?? "")
		) return false;
	}
	return true;
}

/** 工具结果的文本输出（合并 text 部分 + 清洗）。 */
export function resultOutput(result: { content: Array<{ type: string; text?: string }> }): string {
	const cacheKey = result.content;
	const cached = outputCache.get(cacheKey);
	if (cached !== undefined && outputCacheMatches(cached, result.content)) return cached.text;
	const text = cleanText(
		result.content
			.filter((part) => part.type === "text")
			.map((part) => part.text ?? "")
			.join("\n"),
	).trim();
	outputCache.set(cacheKey, {
		parts: result.content.map((part) => part),
		types: result.content.map((part) => part.type),
		texts: result.content.map((part) => part.text ?? ""),
		text,
	});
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
