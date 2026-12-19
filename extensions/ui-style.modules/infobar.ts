/**
 * 十、输入框上方信息条（tokens / 速度 / 首字延迟 / 耗时）
 *
 * 所有数字都来自事件与统一节拍 tick；render 只读缓存，不做 O(会话规模)
 * 的查询（getContextUsage 走 `text.ts` 的共享缓存 contextUsageCached）。
 */

import {
	truncateToWidth,
	visibleWidth,
	type Component,
	type TUI,
} from "@earendil-works/pi-tui";
import type {
	ExtensionAPI,
	Theme,
} from "@earendil-works/pi-coding-agent";
import {
	CHROME_LEFT_PAD,
	chromeLine,
	chromeSeparator,
	PALETTE_BAD,
	PALETTE_OK,
	PALETTE_WARN,
	RESET_FG,
	sgr,
} from "./theme.ts";
import {
	contextUsageCached,
	formatDuration,
	formatPanelDuration,
	formatTokens,
	promptTokens,
} from "./text.ts";
import {
	ANIMATION_TICK_MS,
	createSpeedWave,
	hourglassFrame,
	subscribeAnimationTick,
} from "./motion.ts";
import type { InfoMessageLike, UsageLike } from "./pi-shapes.ts";
import {
	addDelta,
	createTpsState,
	currentSpeed,
	endMessage,
	estimateContentChars,
	liveOutputTokens,
	liveSpeed,
	resetTps,
	startMessage,
	startTurn,
	type TpsState,
} from "./tps-estimator.ts";

/** 信息条在 pi 内部的键，session_shutdown / reload 时用来清掉。 */
const WIDGET_KEY = "input-info-bar";

/** 流式事件的重绘节流（毫秒），与 `motion.ts` 的动画订阅分开。 */
const RENDER_THROTTLE_MS = 100;

/** 信息条图标（Nerd Font 私有区字形；Plane 15 码位写成代理对）。 */
const INFO_ICON_IN = "\uf176";
const INFO_ICON_OUT = "\uf175";
const INFO_ICON_LATENCY = "\uDB80\uDD52"; // U+F0152

const SPEED_UNIT = "tok/s";
const TOKEN_UNIT = "tok";

/** 一个“任务”的计时：agent_start -> agent_settled。 */
interface TaskTimer {
	startedAt: number | undefined;
	endedAt: number | undefined;
	running: boolean;
}

/** 本轮（一次 agent 运行）的 token 统计。 */
interface TurnStats {
	input: number;
	output: number;
	hasUsage: boolean;
}

/** 颜色仍按档位划分；微波速率独立按实时 tok/s 连续计算。 */
function speedColor(speed: number | undefined): string {
	const value = speed !== undefined && Number.isFinite(speed) ? speed : 0;
	return sgr(value <= 60 ? PALETTE_WARN : value <= 150 ? PALETTE_OK : PALETTE_BAD);
}

class InfoBarWidget implements Component {
	// 显式字段：不用 TS“参数属性”写法（不可擦除语法，node 的 strip-only / tsc
	// `--erasableSyntaxOnly` 都会报错；项目约定见 result-overlay.ts）。
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly tps: TpsState;
	private readonly task: TaskTimer;
	private readonly turn: TurnStats;
	/** 本轮还没有真实 usage 时，用来顶上的“当前上下文大小”估算。 */
	private readonly getEstimatedInput: () => number | undefined;
	private readonly speedWaveFrame: () => string;

	constructor(
		tui: TUI,
		theme: Theme,
		tps: TpsState,
		task: TaskTimer,
		turn: TurnStats,
		getEstimatedInput: () => number | undefined,
		speedWaveFrame: () => string,
	) {
		this.tui = tui;
		this.theme = theme;
		this.tps = tps;
		this.task = task;
		this.turn = turn;
		this.getEstimatedInput = getEstimatedInput;
		this.speedWaveFrame = speedWaveFrame;
	}

	invalidate(): void {}

	dispose(): void {}

	/** 本轮流式中、还没落账的输出 token 估算值。 */
	private liveOutput(): number {
		return liveOutputTokens(this.tps);
	}

	/**
	 * 输入那一格的文案：有真实 usage 显示最近一次调用的 prompt；
	 * 还没拿到时先用当前上下文大小顶上，不会长时间空白、最后突然跳出终值。
	 */
	private inputText(): string {
		if (this.turn.hasUsage) return formatTokens(this.turn.input);
		if (this.task.running) {
			const estimate = this.getEstimatedInput();
			if (typeof estimate === "number" && estimate > 0) return formatTokens(estimate);
		}
		return "--";
	}

	/** 当前速度的数值（tok/s）；流式中不足 0.5s 且没有上一次的速度时为 undefined。 */
	private speedValue(): number | undefined {
		return currentSpeed(this.tps, Date.now());
	}

	private currentSpeed(speed: number | undefined): string {
		return speed !== undefined ? speed.toFixed(1) : "--";
	}

	/** 首字延迟一格的文案。 */
	private ttftText(): string {
		const ttft = this.tps.ttftMs;
		return ttft !== undefined ? formatPanelDuration(ttft) : "--";
	}

	private currentElapsed(): string {
		const { startedAt, endedAt, running } = this.task;
		if (startedAt === undefined) return "--";
		return formatDuration((running ? Date.now() : (endedAt ?? Date.now())) - startedAt);
	}

	render(width: number): string[] {
		const outputTotal = this.turn.output + this.liveOutput();
		const hasOutput = this.turn.hasUsage || outputTotal > 0;

		// 活动时按任务或流式输出的起点选帧；空闲图标也占两列，保住耗时数字的位置。
		const animating = this.task.running || this.tps.startedAt !== undefined;
		const animationStart = this.task.startedAt ?? this.tps.startedAt;
		const elapsed =
			animating && animationStart !== undefined ? Math.max(0, Date.now() - animationStart) : 0;
		const elapsedIcon = animating ? hourglassFrame(elapsed) : "⠁ ";
		// 双列盲文字形自身定宽，只给两格图标上档位色，速度数字不染色。
		const speed = this.speedValue();
		const speedPart = `${speedColor(speed)}${this.speedWaveFrame()}${RESET_FG} `;

		// 数据文字与耗时图标用默认前景色；分隔点由 chromeSeparator() 统一用 muted。
		const parts = [
			`${INFO_ICON_IN} ${this.inputText()} ${TOKEN_UNIT}`,
			`${INFO_ICON_OUT} ${hasOutput ? formatTokens(outputTotal) : "--"} ${TOKEN_UNIT}`,
			`${speedPart}${this.currentSpeed(speed)} ${SPEED_UNIT}`,
			`${INFO_ICON_LATENCY} ${this.ttftText()}`,
			`${elapsedIcon} ${this.currentElapsed()}`,
		];

		const line = parts.join(chromeSeparator(this.theme));

		// 给 chromeLine 的左侧缩进预留宽度，整条只占一行。
		const available = Math.max(1, width - CHROME_LEFT_PAD);
		const body = visibleWidth(line) > available ? truncateToWidth(line, available, "...") : line;
		// 整条加粗：行内的图标色序列只含前景复位（39），不会关掉加粗。
		return [chromeLine(body)];
	}
}

export function setupInfoBar(pi: ExtensionAPI, onTui?: (tui: TUI) => void): void {
	const tps = createTpsState();
	const task: TaskTimer = { startedAt: undefined, endedAt: undefined, running: false };
	const turn: TurnStats = { input: 0, output: 0, hasUsage: false };
	const speedWave = createSpeedWave();

	let tui: TUI | undefined;
	/** 当前是否在 TUI 模式：非 TUI（print/json）没有 widget 可刷，别空转 100ms 定时器。 */
	let tuiMode = false;
	/** 统一动画节拍的退订函数（见 motion.ts 的 subscribeAnimationTick）。 */
	let unsubscribeTick: (() => void) | undefined;
	let lastRenderAt = 0;
	/** tick 空转去重：上次触发重渲染时的廉价显示快照。 */
	let lastTickSnapshot = "";

	/**
	 * 当前上下文大小（token）：本轮第一条消息结束前，用它顶上输入那一格。
	 * 只在 refresh 时真正调 pi 的 getContextUsage()——它每次都会重建整个会话
	 * 投影（O(会话规模)），不能放在 render 的每帧路径上。
	 */
	let contextTokens: number | undefined;
	let refreshContextTokens: () => void = () => {};

	/** 清零信息条状态：切会话后不应残留上一个会话的数字。 */
	const resetStats = () => {
		resetTps(tps);
		speedWave.reset();
		task.startedAt = undefined;
		task.endedAt = undefined;
		task.running = false;
		turn.input = 0;
		turn.output = 0;
		turn.hasUsage = false;
		contextTokens = undefined;
		lastTickSnapshot = "";
	};

	/** 只有在“任务进行中”或“正在流式”时才需要定时跳动。 */
	const needsLiveUpdates = () => task.running || tps.startedAt !== undefined;

	const startLiveUpdates = () => {
		if (unsubscribeTick) return;
		unsubscribeTick = subscribeAnimationTick("input-info-bar", (now) => {
			speedWave.update(now, liveSpeed(tps, now));
			// 流式消息可能早于 agent_start；也要用它的起点推进快照。
			const elapsed = now - (task.startedAt ?? tps.startedAt ?? now);
			const snapshot = `${Math.round(tps.outputTokens)}|${Math.floor(elapsed / ANIMATION_TICK_MS)}|${speedWave.frame()}`;
			if (snapshot === lastTickSnapshot) return;
			lastTickSnapshot = snapshot;
			tui?.requestRender();
		});
	};

	const stopLiveUpdates = () => {
		unsubscribeTick?.();
		unsubscribeTick = undefined;
	};

	const requestLiveRender = () => {
		// 非 TUI 模式：没有 widget，不必起订阅节拍，也不请求重绘。
		if (!tuiMode) return;
		if (needsLiveUpdates()) startLiveUpdates();
		else stopLiveUpdates();

		const now = Date.now();
		speedWave.update(now, liveSpeed(tps, now));
		if (now - lastRenderAt < RENDER_THROTTLE_MS) return;
		lastRenderAt = now;
		tui?.requestRender();
	};

	/**
	 * 用最新的 usage 更新输入那一格（覆盖而非累加：usage 在 start/update/end
	 * 各来一次，工具往返后显示最新一轮的 prompt，不会越滚越大）。
	 */
	const syncPrompt = (usage: UsageLike | undefined) => {
		const prompt = promptTokens(usage);
		// 不在此处检查 task.running：message_start/message_update 的调用点
		// 要求 usage 到了就显示（不依赖 agent_start 先到达的事件顺序）；
		// message_end 落账 output 时才要求 running（避免历史回放污染），
		// prompt 显示不设防。
		if (prompt <= 0) return;
		turn.input = prompt;
		turn.hasUsage = true;
	};

	pi.on("message_start", (event) => {
		const message = event.message as unknown as InfoMessageLike;
		if (message.role !== "assistant") return;
		startMessage(tps, Date.now(), message.usage?.output ?? 0);

		// Anthropic 这类 provider 在 message_start 就会带回 input_tokens / cache_*。
		syncPrompt(message.usage);

		requestLiveRender();
	});

	pi.on("message_update", (event) => {
		const message = event.message as unknown as InfoMessageLike;
		if (message.role !== "assistant" || tps.startedAt === undefined) return;

		// 部分 provider 中途就会给出真实 output，优先采用。
		const realOutput = message.usage?.output ?? 0;

		// 多数 provider 只在结束时才给 usage，这里按“已输出字符数 × 校准比例”实时估算。
		const streamEvent = event.assistantMessageEvent as unknown as {
			type?: string;
			delta?: string;
		};
		const isDelta =
			streamEvent.type === "text_delta" ||
			streamEvent.type === "thinking_delta" ||
			streamEvent.type === "toolcall_delta";
		// 首字延迟由估算器记（只记第一份：后续工具往返的新消息不覆盖）。
		addDelta(tps, Date.now(), isDelta ? (streamEvent.delta?.length ?? 0) : 0, realOutput, task.startedAt);
		syncPrompt(message.usage);
		requestLiveRender();
	});

	pi.on("message_end", (event) => {
		const message = event.message as unknown as InfoMessageLike;
		if (message.role === "assistant" && tps.startedAt !== undefined) {
			const { output } = endMessage(
				tps,
				Date.now(),
				message.usage?.output,
				estimateContentChars(message.content),
			);

			// 只在“本轮 agent 运行中”才落账，避免历史回放污染数字。
			// provider 没回 output 时 endMessage 已用估算值兜底。
			syncPrompt(message.usage);
			if (task.running) turn.output += Math.round(output);
		}
		refreshContextTokens();
		requestLiveRender();
	});

	pi.on("agent_start", () => {
		task.startedAt = Date.now();
		task.endedAt = undefined;
		task.running = true;

		// 新的一轮，输入/输出重新计数，首字延迟清零重测。
		turn.input = 0;
		turn.output = 0;
		turn.hasUsage = false;
		startTurn(tps);

		requestLiveRender();
	});

	const endTask = () => {
		if (!task.running) return;
		task.endedAt = Date.now();
		task.running = false;
		requestLiveRender();
	};

	pi.on("agent_end", endTask);
	pi.on("agent_settled", endTask);

	pi.on("session_start", (_event, ctx) => {
		tuiMode = ctx.mode === "tui";
		if (ctx.mode !== "tui") return;

		// 换会话了：清掉上一会话的 token/耗时，避免信息条开局显示旧数字。
		resetStats();

		// 上下文大小只在 message_end / session_start 时算一次，render 只读缓存。
		refreshContextTokens = () => {
			const tokens = contextUsageCached(ctx)?.tokens;
			contextTokens = typeof tokens === "number" ? tokens : undefined;
		};
		refreshContextTokens();

		ctx.ui.setWidget(
			WIDGET_KEY,
			(ui, theme) => {
				onTui?.(ui);
				tui = ui;
				return new InfoBarWidget(
					ui,
					theme,
					tps,
					task,
					turn,
					() => contextTokens,
					speedWave.frame,
				);
			},
			{ placement: "aboveEditor" },
		);
		requestLiveRender();
	});

	pi.on("session_shutdown", (_event, ctx) => {
		tuiMode = false;
		ctx.ui.setWidget(WIDGET_KEY, undefined);
		stopLiveUpdates();
		tui = undefined;
		refreshContextTokens = () => {};
		resetStats();
	});
}
