/**
 * 动画层：统一节拍、循环标记与标题扫光。
 *
 *   - **节拍** `ANIMATION_TICK_MS`：共用订阅定时器的请求间隔；
 *   - **缓存粒度** `SIGNATURE_TICK_MS` / `SIGNATURE_TICK_FAST_MS`：恒为节拍或其一半；
 *   - **观感参数**：决定选哪一帧，不决定何时重绘。
 *
 * 标记与扫光都按时间现算，不另开定时器；扫光只在 `FEATURES.shimmerTitle`
 * 打开且有起点时逐字符上色。
 */

import {
	FEATURES,
	mixRgb,
	perCharGradient,
	RESET_FG,
	sgr,
	SHIMMER_HIGHLIGHT_RGB,
} from "./theme.ts";
import type { Rgb } from "./theme.ts";

// ---- 统一动画节拍 ----------------------------------------------------------

/**
 * 共用节拍间隔（毫秒）。100ms 约为每秒 10 次打点，不等于实际帧率：宿主可合并
 * 重绘请求，流式输出等也能触发重绘。短于节拍的动画帧可能不会被采到。
 * 降低间隔会增加任务期间的重绘压力，不为单个动画调快全局节拍。
 */
export const ANIMATION_TICK_MS = 100;

// ---- 缓存粒度：恒为「节拍」或「节拍的一半」 -------------------------------
//
// 缓存键决定「多久才允许换号」。它**不能**写第三个数字：写成 40/150 这种，
// 「调一个数会影响什么」就又没有答案了。
//
//   - SIGNATURE_TICK_MS      = 节拍    ：跟画面同频的内容（摘要块的扫光/耗时）
//   - SIGNATURE_TICK_FAST_MS = 节拍 ÷2 ：高频重算太贵、但必须比画面更细的内容
//     （子代理块签名、助手流式正文分帧、扫光帧号）

/** 缓存粒度：与节拍同档。 */
export const SIGNATURE_TICK_MS = ANIMATION_TICK_MS;
/** 缓存粒度：节拍 ÷ 2（高频重算贵、但又不能冻住的地方）。 */
export const SIGNATURE_TICK_FAST_MS = ANIMATION_TICK_MS / 2;

// ---- 观感参数（动画**长什么样**，不是多久画一次） ------------------------
//
// 这些数改了只影响观感与重算量，不影响节拍本身；统一放在这里是为了「调动画
// 先看这一个文件」，不是为了把它们并进节拍。

/**
 * 扫光往返周期（毫秒）：左 → 右 → 左。
 *
 * 调慢过一次（1400 → 2800）：1.4s 一个来回在 10fps 的帧下像"闪"，慢下来才读得出
 * "光带在移动"。这是全局旋钮，标题 / 工具面板 / `!` 命令 / 思考块共用。
 */
export const SHIMMER_PERIOD_MS = 2800;

/** 思考块窗口内容的刷新节拍：高速流式时统一 4 行尾窗每帧重排会一直「往上顶」，按 ~7Hz 取快照让滚动变成稳定步进。 */
export const THINKING_REFRESH_MS = 150;
/** 月相（工作中转圈）每帧间隔：月亮转一圈 = 8 × 这个数。 */
export const WORKING_INTERVAL_MS = 180;
/** 输入框「工作中」呼吸文案的周期（毫秒）。 */
export const BREATH_PERIOD_MS = 3400;
/** 信息条耗时旋转图标的换帧间隔（4 帧轮转）。 */
export const TIME_SPINNER_FRAME_MS = 1200;

/** 相对起点（缺失时用零点）的周期内位置，负时间也绕回到 [0, periodMs)。 */
function cyclePhaseMs(now: number, startedAt: number | undefined, periodMs: number): number {
	const elapsed = now - (startedAt ?? 0);
	return ((elapsed % periodMs) + periodMs) % periodMs;
}

/** 按各帧的累计停留时间选帧；到达边界时切到下一帧。 */
function timedFrameAt(frames: readonly string[], intervalsMs: readonly number[], phaseMs: number): string {
	let end = 0;
	for (let i = 0; i < frames.length; i += 1) {
		end += intervalsMs[i]!;
		if (phaseMs < end) return frames[i]!;
	}
	return frames[0]!;
}

/** 子代理运行中进度行的循环箭头（4 帧轮转）。 */
export const LOOP_FRAMES = ["↺", "↻", "⟳", "⟲"] as const;
export const LOOP_FRAME_MS = 200;
export const LOOP_PERIOD_MS = LOOP_FRAMES.length * LOOP_FRAME_MS;

/** 按经过时间取循环箭头当前帧；无起点时按当前时间循环。 */
export function loopFrame(now = Date.now(), startedAt?: number): string {
	const phase = cyclePhaseMs(now, startedAt, LOOP_PERIOD_MS);
	return LOOP_FRAMES[Math.floor(phase / LOOP_FRAME_MS) % LOOP_FRAMES.length]!;
}

/** 星脉冲状态标记的帧序列与停留时间。 */
export const STAR_PULSE_FRAMES = ["✶", "✷", "✸", "✹", "✺", "✹", "✸", "✷"] as const;
export const STAR_PULSE_INTERVALS_MS = [220, 90, 70, 90, 250, 90, 70, 90] as const;
export const STAR_PULSE_PERIOD_MS = STAR_PULSE_INTERVALS_MS.reduce((sum, ms) => sum + ms, 0);

/** 按经过时间取 star_pulse 当前帧；无起点时按当前时间循环。 */
export function starPulseFrame(now = Date.now(), startedAt?: number): string {
	return timedFrameAt(STAR_PULSE_FRAMES, STAR_PULSE_INTERVALS_MS, cyclePhaseMs(now, startedAt, STAR_PULSE_PERIOD_MS));
}

/** 沙流状态标记的帧序列与停留时间。 */
const SAND_FLOW_FORWARD = Array.from("⠁⠂⠄⡀⠈⡈⡐⡠⣀⣁⣂⣄⣌⣔⣤⣥⣦⣮⣶⣷⣿");
export const SAND_FLOW_FRAMES = [
	...SAND_FLOW_FORWARD,
	"⣿",
	...SAND_FLOW_FORWARD.slice(0, -1).reverse(),
] as const;
const SAND_FLOW_MID = Math.floor(SAND_FLOW_FRAMES.length / 2);
export const SAND_FLOW_INTERVALS_MS = SAND_FLOW_FRAMES.map((_, index) => {
	if (index <= 4 || index >= SAND_FLOW_FRAMES.length - 5) return 110;
	if (index === SAND_FLOW_MID) return 220;
	if (Math.abs(index - SAND_FLOW_MID) <= 2) return 85;
	return 70;
}) as readonly number[];
export const SAND_FLOW_PERIOD_MS = SAND_FLOW_INTERVALS_MS.reduce((sum, ms) => sum + ms, 0);

/** 按经过时间取 sand_flow 当前帧；无起点时按当前时间循环。 */
export function sandFlowFrame(now = Date.now(), startedAt?: number): string {
	return timedFrameAt(SAND_FLOW_FRAMES, SAND_FLOW_INTERVALS_MS, cyclePhaseMs(now, startedAt, SAND_FLOW_PERIOD_MS));
}

// ---- 标题扫光 --------------------------------------------------------------
// 和块时钟一样，按已有的渲染帧现算，不为单个块开定时器。

/** 高亮带宽度（字符数）：越大越柔和。 */
const SHIMMER_BAND = 2.5;
/** 高亮处向白色混合的最大比例（只提亮，不换色相）。 */
const SHIMMER_MIX = 0.78;

/** 相位（0~1）：三角波，0 = 高亮带在最左，1 = 在最右。 */
export function shimmerPosition(startedAt: number, now = Date.now()): number {
	const phase = ((now - startedAt) % SHIMMER_PERIOD_MS) / SHIMMER_PERIOD_MS;
	// JS 的 % 对负数返回负数，先归一化回 [0,1)
	const wrapped = phase < 0 ? phase + 1 : phase;
	return wrapped < 0.5 ? wrapped * 2 : (1 - wrapped) * 2;
}

/** 扫光缓存键（帧序号）：相位变了标题就得重画，否则动画会停在缓存里。 */
export function shimmerFrame(startedAt: number | undefined, now = Date.now()): number {
	if (startedAt === undefined) return 0;
	return Math.floor((now - startedAt) / SIGNATURE_TICK_FAST_MS);
}

/**
 * 扫光用的 SGR 缓存：`base 色 + 量化后的混合比例 → 转义串`。
 *
 * 每帧每个字符都要一条 SGR；比例是连续值，但肉眼分辨不到 1/64 的差别，所以量化到
 * 64 档做缓存。缓存上限很小（base 只有几种颜色 × 64 档），可以放心常驻进程。
 */
const SHIMMER_SGR_STEPS = 64;
const shimmerSgrCache = new Map<string, string>();

function shimmerSgr(base: Rgb, t: number): string {
	const step = Math.round(Math.max(0, Math.min(1, t)) * SHIMMER_SGR_STEPS);
	const key = `${base[0]},${base[1]},${base[2]}|${step}`;
	const cached = shimmerSgrCache.get(key);
	if (cached !== undefined) return cached;
	const mixed = mixRgb(base, SHIMMER_HIGHLIGHT_RGB, step / SHIMMER_SGR_STEPS);
	const value = sgr(mixed);
	if (shimmerSgrCache.size < 512) shimmerSgrCache.set(key, value);
	return value;
}

/**
 * 文本扫光：每个字符按到高亮带中心的距离从 base 混向白色，带中心左右往返。
 *
 * SGR 是零宽转义，因此 visibleWidth 与原文本一致，后面的 truncateToWidth 不受影响；
 * `startedAt` 缺失（历史块 / 已结束）时退化成单色，不闪烁。
 */
export function shimmerText(
	text: string,
	base: Rgb,
	startedAt: number | undefined,
	now = Date.now(),
): string {
	if (!FEATURES.shimmerTitle || startedAt === undefined || text.length === 0) {
		return `${sgr(base)}${text}${RESET_FG}`;
	}

	const chars = Array.from(text);
	const center = shimmerPosition(startedAt, now) * Math.max(0, chars.length - 1);
	const out = perCharGradient(chars, (index) => {
		const distance = Math.abs(index - center);
		// 平滑衰减的高亮带：带中心最亮，带外回到原色。
		const weight = distance >= SHIMMER_BAND ? 0 : (1 - distance / SHIMMER_BAND) ** 2;
		return shimmerSgr(base, weight * SHIMMER_MIX);
	});
	return `${out}${RESET_FG}`;
}

type TickListener = (now: number) => void;

const tickListeners = new Map<string, TickListener>();
let tickTimer: ReturnType<typeof setInterval> | undefined;

function startTicker(): void {
	if (tickTimer) return;
	tickTimer = setInterval(() => {
		const now = Date.now();
		for (const listener of [...tickListeners.values()]) {
			try {
				listener(now);
			} catch {
				// 动画只是装饰：一个 listener 失败不能拖垮整个 tick，更不能变成
				// uncaught exception 把 pi 进程带走。
			}
		}
	}, ANIMATION_TICK_MS);
	// 不阻止进程退出。
	(tickTimer as { unref?: () => void }).unref?.();
}

function stopTicker(): void {
	if (!tickTimer) return;
	clearInterval(tickTimer);
	tickTimer = undefined;
}

/**
 * 订阅动画节拍（幂等：同 id 会替换旧回调，方便 /reload）。
 *
 * 返回退订函数；最后一个订阅者退订时定时器自动停掉，空闲时不会有任何 timer。
 */
export function subscribeAnimationTick(id: string, listener: TickListener): () => void {
	tickListeners.set(id, listener);
	startTicker();
	return () => {
		if (tickListeners.get(id) === listener) tickListeners.delete(id);
		if (tickListeners.size === 0) stopTicker();
	};
}