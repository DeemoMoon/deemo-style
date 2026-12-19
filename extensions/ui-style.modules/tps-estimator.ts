/**
 * 信息条的速度估算：流式中按「已输出字符 × 校准比例」估 tok/s，消息结束时用真实
 * `usage.output` 校准比例，并记下本轮首字延迟。
 *
 * 为什么单独成模块：这套规则以前全在 `setupInfoBar()` 的事件闭包里（`calibrate`、
 * `max(real, est × ratio)`、首字延迟「只记第一份」、0.2s/0.5s 两道门槛），**零直接
 * 测试覆盖**——只有把它写成纯状态机才能在不等真实 provider 的情况下验证。
 *
 * 状态是个普通对象（`state`），渲染侧可以直接读字段；**规则只在方法里**。
 */

import type { ThinkingContentLike } from "./pi-shapes.ts";

/** 校准比例的初始值（经验值：1 token ≈ 0.3 个字符，中英混排）。 */
const DEFAULT_TOKENS_PER_CHAR = 0.3;
const MIN_TOKENS_PER_CHAR = 0.12;
const MAX_TOKENS_PER_CHAR = 1.4;

/** 只用于校准的字符量级估计：超长字符串截断，避免几 MB 的参数整段 stringify。 */
const ESTIMATE_STRING_LIMIT = 4000;
/** 校准累计的最小字符数：太小的样本信噪比不够。 */
const MIN_CALIBRATION_CHARS = 40;
/** 结束时的速度只在跑够这么久之后才采信（一帧内跑完的短回复没有意义）。 */
const MIN_SPEED_ELAPSED_SEC = 0.2;
/** 流式中的实时速度要跑够这么久才显示（否则前几帧会跳到离谱的数值）。 */
const MIN_LIVE_SPEED_SEC = 0.5;

/** 估算状态（字段名与原实现一致，便于渲染侧直接读）。 */
export interface TpsState {
	/** 当前消息开始流式的时刻；undefined = 没有在流式。 */
	startedAt: number | undefined;
	/** 当前这条消息已产生的 output token（估算或 provider 给的）。 */
	outputTokens: number;
	/** 本次消息累计输出的字符数（估算基准）。 */
	estimatedChars: number;
	/** 校准后的 tokens/char 比例。 */
	tokensPerChar: number;
	/** 上一条消息结束时的平均速度（tok/s）。 */
	last: number | undefined;
	/** 本轮首字延迟（毫秒）；本轮还没吐字时为 undefined。 */
	ttftMs: number | undefined;
	/** 校准累计：真实 output token 与内容字符数。 */
	realTokens: number;
	contentChars: number;
}

export function createTpsState(): TpsState {
	return {
		startedAt: undefined,
		outputTokens: 0,
		estimatedChars: 0,
		tokensPerChar: DEFAULT_TOKENS_PER_CHAR,
		last: undefined,
		ttftMs: undefined,
		realTokens: 0,
		contentChars: 0,
	};
}

/** 会话级重置：清掉速度、校准累计与首字延迟。 */
export function resetTps(state: TpsState): void {
	state.startedAt = undefined;
	state.outputTokens = 0;
	state.estimatedChars = 0;
	state.last = undefined;
	state.ttftMs = undefined;
	state.realTokens = 0;
	state.contentChars = 0;
	state.tokensPerChar = DEFAULT_TOKENS_PER_CHAR;
}

/** 新一轮 agent 运行：只清首字延迟（校准累计跨轮保留，样本越多越准）。 */
export function startTurn(state: TpsState): void {
	state.ttftMs = undefined;
}

/** 一条助手消息开始（同轮的第二条消息也走这里）：重置流式计时与计数。 */
export function startMessage(state: TpsState, now: number, outputTokens = 0): void {
	state.startedAt = now;
	state.outputTokens = outputTokens;
	state.estimatedChars = 0;
	state.last = undefined;
}

/**
 * 流式增量：`chars` 是这一帧新增的字符数，`realOutput` 是 provider 中途给的
 * output（有的 provider 只在结束时给，所以两者取大）。
 *
 * `turnStartedAt` 只在首字延迟还没记下时用来算 ttft（**只记第一份**：后续工具往返
 * 产生的新消息不覆盖）。
 */
export function addDelta(
	state: TpsState,
	now: number,
	chars: number,
	realOutput: number,
	turnStartedAt: number | undefined,
): void {
	if (state.startedAt === undefined) return;
	if (chars > 0) {
		state.estimatedChars += chars;
		if (state.ttftMs === undefined) {
			state.ttftMs = Math.max(0, now - (turnStartedAt ?? now));
		}
	}
	state.outputTokens = Math.max(realOutput, state.estimatedChars * state.tokensPerChar);
}

/**
 * 一条助手消息结束：用真实 output（有的话）算平均速度、校准比例，然后清空流式计数。
 * 返回**落账用的 output**：provider 没给就用估算值。
 */
export function endMessage(
	state: TpsState,
	now: number,
	realOutput: number | undefined,
	contentChars: number,
): { output: number } {
	const startedAt = state.startedAt;
	const output = realOutput !== undefined && realOutput > 0 ? realOutput : state.outputTokens;
	if (startedAt !== undefined) {
		const elapsedSec = (now - startedAt) / 1000;
		if (elapsedSec > MIN_SPEED_ELAPSED_SEC && output > 0) state.last = output / elapsedSec;
		calibrate(state, realOutput ?? 0, contentChars);
	}
	state.startedAt = undefined;
	state.outputTokens = 0;
	state.estimatedChars = 0;
	return { output };
}

/** 校准 tokens/char 比例（样本太小或没有真实 output 时不动）。 */
function calibrate(state: TpsState, output: number, chars: number): void {
	if (output <= 0 || chars < MIN_CALIBRATION_CHARS) return;
	state.realTokens += output;
	state.contentChars += chars;
	const ratio = state.realTokens / state.contentChars;
	state.tokensPerChar = Math.min(MAX_TOKENS_PER_CHAR, Math.max(MIN_TOKENS_PER_CHAR, ratio));
}

/** 本次流式的实时速度（tok/s）；满 0.5s 才给，不回退到上一条消息。 */
export function liveSpeed(state: TpsState, now: number): number | undefined {
	const { startedAt, outputTokens } = state;
	if (startedAt !== undefined && outputTokens > 0) {
		const elapsedSec = (now - startedAt) / 1_000;
		if (elapsedSec >= MIN_LIVE_SPEED_SEC) return outputTokens / elapsedSec;
	}
	return undefined;
}

/** 显示值可回退到已结束消息的平均速度，但不会用该值驱动动画。 */
export function currentSpeed(state: TpsState, now: number): number | undefined {
	return liveSpeed(state, now) ?? state.last;
}

/** 本轮流式中、还没落账的输出 token 估算值（非流式时为 0）。 */
export function liveOutputTokens(state: TpsState): number {
	return state.startedAt !== undefined ? state.outputTokens : 0;
}

/**
 * 统计助手消息内容里的字符数：文本 + 思考 + 工具参数（校准基准）。
 *
 * 块级预算：`safeJsonLengthBounded` 只截超长字符串，大数组/深嵌套的结构本身仍会
 * 被全量遍历，所以再加一道总量闸门，超预算就不再往下扫——校准是渐进的，少采一块无妨。
 */
export function estimateContentChars(content: string | ThinkingContentLike[] | undefined): number {
	if (typeof content === "string") return content.length;
	if (!Array.isArray(content)) return 0;

	let chars = 0;
	let budget = 8192;
	for (const block of content) {
		if (budget <= 0) break;
		if (!block || typeof block !== "object") continue;
		let blockChars = 0;
		if (block.type === "text") blockChars = (block as { text?: string }).text?.length ?? 0;
		else if (block.type === "thinking") blockChars = block.thinking?.length ?? 0;
		else blockChars = safeJsonLengthBounded(block);
		chars += blockChars;
		budget -= blockChars;
	}
	return chars;
}

/** 序列化长度（超长字符串截断），用于非文本块（工具调用参数）的字符量级估计。 */
function safeJsonLengthBounded(value: unknown): number {
	try {
		const length = JSON.stringify(value, (_key, val: unknown) =>
			typeof val === "string" && val.length > ESTIMATE_STRING_LIMIT
				? val.slice(0, ESTIMATE_STRING_LIMIT)
				: val,
		)?.length;
		return length ?? 0;
	} catch {
		return 0;
	}
}