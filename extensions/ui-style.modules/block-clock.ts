/**
 * 块时钟：有生命周期的东西（思考块 / 工具面板 / `!` 命令框 / 子代理 / 摘要块）
 * 共用的计时状态与它的展示口径。
 *
 * 设计要点：**只存时间戳，耗时在已有的渲染帧里现算**，块本身不持有定时器。
 * `touchClock` 幂等（不推迟开始、不覆盖已定格结束）。
 *
 * 拆自 `text.ts`：这一族是「块」的概念，不是文本格式化。
 */

import {
	sgr,
	BOLD_ON,
	BOLD_OFF,
	RESET_FG,
	ICON_CLOCK,
	PALETTE_BAD,
} from "./theme.ts";
import type {
	Rgb,
} from "./theme.ts";
import { shimmerText } from "./motion.ts";
import { formatPanelDuration } from "./text.ts";

/**
 * 所有“有生命周期”的块共用的计时状态：只存时间戳，耗时在渲染时现算。
 *
 * 思考块、工具面板、`!` 内联命令都用这一套：块一出现就开始计时、结束就地
 * 定格，不为每个块新增定时器。
 */
export interface BlockClock {
	startedAt?: number;
	endedAt?: number;
}

/** 面板计时状态（各面板的附加字段由子接口补上）。 */
type TimerState = BlockClock;

export function getTimerState(context: { state: unknown }): TimerState {
	if (!context.state || typeof context.state !== "object") {
		context.state = {};
	}
	return context.state as TimerState;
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
	/** 错误态尾标：单独使用错误红，不改变标题类别色。 */
	errorMark?: boolean;
	/** 与选帧/耗时共享的帧时间戳；省略时由 shimmerText 取当前时间。 */
	now?: number;
}
export function blockTitle(spec: BlockTitleSpec): string {
	const prefix = spec.icon ? `${spec.icon} ` : "";
	const extras = (spec.extras ?? []).filter((x): x is string => x !== undefined && x !== "");
	const plain = `${prefix}${spec.label}${extras.map((x) => ` · ${x}`).join("")}`;
	if (spec.errorMark !== true) {
		return spec.running
			? `${BOLD_ON}${shimmerText(plain, spec.accent, spec.startedAt, spec.now)}${BOLD_OFF}${RESET_FG}`
			: `${sgr(spec.accent)}${BOLD_ON}${plain}${BOLD_OFF}${RESET_FG}`;
	}
	const head = `${prefix}${spec.label}`;
	const tail = extras.map((x) => ` · ${x}`).join("");
	const marker = `${sgr(PALETTE_BAD)} ✘${RESET_FG}`;
	if (spec.running) {
		return `${BOLD_ON}${shimmerText(head, spec.accent, spec.startedAt, spec.now)}${BOLD_OFF}${RESET_FG}${marker}${tail ? `${sgr(spec.accent)}${BOLD_ON}${tail}${BOLD_OFF}${RESET_FG}` : ""}`;
	}
	return `${sgr(spec.accent)}${BOLD_ON}${head}${BOLD_OFF}${RESET_FG}${marker}${tail ? `${sgr(spec.accent)}${BOLD_ON}${tail}${BOLD_OFF}${RESET_FG}` : ""}`;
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

