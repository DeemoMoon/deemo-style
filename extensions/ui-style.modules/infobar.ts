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
	type TuiMouseEvent,
	type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { claimPickerPress } from "./picker-coordinator.ts";
import { isResultOverlayActive } from "./result-overlay.ts";
import type {
	ExtensionAPI,
	ExtensionContext,
	Theme,
} from "@earendil-works/pi-coding-agent";
import {
	CHROME_LEFT_PAD,
	HOURGLASS_TOP_RGB,
	chromeLine,
	chromeSeparator,
	PALETTE_BAD,
	PALETTE_MUTED,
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
import type { UsageLike } from "./pi-shapes.ts";
import { TpsEstimator } from "./tps-estimator.ts";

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
const OUTPUT_NUMBER = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** 一个“任务”的计时：agent_start -> agent_end（或 agent_settled，先到者结束）。 */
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
	private readonly theme: Theme;
	private readonly tps: TpsEstimator;
	private readonly task: TaskTimer;
	private readonly turn: TurnStats;
	/** 本轮还没有真实 usage 时，用来顶上的“当前上下文大小”估算。 */
	private readonly getEstimatedInput: () => number | undefined;
	private readonly speedWaveFrame: () => string;
	private readonly onOpenFiles?: () => void;
	private paperclipRange: { start: number; end: number } | undefined;

	constructor(
		theme: Theme,
		tps: TpsEstimator,
		task: TaskTimer,
		turn: TurnStats,
		getEstimatedInput: () => number | undefined,
		speedWaveFrame: () => string,
		onOpenFiles?: () => void,
	) {
		this.theme = theme;
		this.tps = tps;
		this.task = task;
		this.turn = turn;
		this.getEstimatedInput = getEstimatedInput;
		this.speedWaveFrame = speedWaveFrame;
		this.onOpenFiles = onOpenFiles;
	}

	invalidate(): void {}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		// Pi 1.12 fullscreen 仍可能把鼠标直接派发给下层信息条：结果弹窗活跃时只认领不动作。
		if (isResultOverlayActive()) return { handled: true };
		if (!this.onOpenFiles || event.button !== "left") return undefined;
		const range = this.paperclipRange;
		if (!range || event.x < range.start || event.x >= range.end) return undefined;
		if (event.type === "press") {
			claimPickerPress("file");
			return { handled: true };
		}
		if (event.type === "click") {
			this.onOpenFiles();
			return { handled: true, render: false };
		}
		return undefined;
	}

	dispose(): void {}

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
		const outputTotal = this.turn.output + this.tps.liveOutput;
		const hasOutput = this.turn.hasUsage || outputTotal > 0;

		// 活动时按任务或流式输出的起点选帧；空闲回到上半部堆沙帧，占两列保住耗时数字的位置。
		const streamStart = this.tps.streamStartedAt;
		const animating = this.task.running || streamStart !== undefined;
		const animationStart = animating ? (this.task.startedAt ?? streamStart) : undefined;
		const hourglass = animationStart !== undefined ? hourglassFrame(Math.max(0, Date.now() - animationStart)) : undefined;
		const elapsedIcon = hourglass ? `${sgr(hourglass.color)}${hourglass.glyph}${RESET_FG}` : `${sgr(HOURGLASS_TOP_RGB)}⠙⠋${RESET_FG}`;
		// 微波与数值使用同一份实时速度；整轮平均只在结束后出现，不驱动动画。
		const speed = animating ? this.tps.liveSpeed : this.tps.turnSpeed;
		const speedText = speed !== undefined ? `${animating ? "~" : ""}${speed.toFixed(1)}` : "--";
		const speedPart = `${speedColor(speed)}${this.speedWaveFrame()}${RESET_FG} `;

		const outputPart = (label: string) => `${INFO_ICON_OUT} ${label} ${TOKEN_UNIT}`;
		const parts = [
			`${INFO_ICON_IN} ${this.inputText()} ${TOKEN_UNIT}`,
			outputPart(hasOutput ? OUTPUT_NUMBER.format(outputTotal) : "--"),
			`${speedPart}${speedText} ${SPEED_UNIT}`,
			`${INFO_ICON_LATENCY} ${this.ttftText()}`,
			`${elapsedIcon} ${this.currentElapsed()}`,
		];

		// 行首曲别针入口：热区宽度与渲染前缀同源（图标 + 后空格），窄屏放不下时安全隐藏。
		const available = Math.max(0, width - CHROME_LEFT_PAD);
		const rawPaperPrefix = this.onOpenFiles ? `${sgr(PALETTE_MUTED)}\uf0c6${RESET_FG}  ` : "";
		const rawPaperWidth = visibleWidth(rawPaperPrefix);
		const paperPrefix = rawPaperWidth > 0 && available >= rawPaperWidth ? rawPaperPrefix : "";
		const paperWidth = visibleWidth(paperPrefix);
		this.paperclipRange = paperWidth > 0
			? { start: CHROME_LEFT_PAD, end: CHROME_LEFT_PAD + paperWidth }
			: undefined;

		// 优先显示完整输出计数；窄屏先缩写这一格，再走整行原有截断。
		const sep = chromeSeparator(this.theme);
		const bodyBudget = Math.max(0, available - paperWidth);
		let line = parts.join(sep);
		if (hasOutput && visibleWidth(line) > bodyBudget) {
			parts[1] = outputPart(formatTokens(Math.round(outputTotal)));
			line = parts.join(sep);
		}
		const body = bodyBudget > 0
			? (visibleWidth(line) > bodyBudget ? truncateToWidth(line, bodyBudget, "...") : line)
			: "";
		// 整条加粗：行内的图标色序列只含前景复位（39），不会关掉加粗。
		return [chromeLine(paperPrefix + body)];
	}
}

export function setupInfoBar(
	pi: ExtensionAPI,
	onTui?: (tui: TUI) => void,
	openFiles?: (ctx: ExtensionContext) => void,
): void {
	const tps = new TpsEstimator();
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
		tps.reset();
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
	const needsLiveUpdates = () => task.running || tps.streamStartedAt !== undefined;

	const startLiveUpdates = () => {
		if (unsubscribeTick) return;
		unsubscribeTick = subscribeAnimationTick(WIDGET_KEY, (now) => {
			tps.sampleSpeed(now);
			speedWave.update(now, tps.liveSpeed);
			// 流式消息可能早于 agent_start；也要用它的起点推进快照。
			const elapsed = now - (task.startedAt ?? tps.streamStartedAt ?? now);
			const snapshot = `${Math.round(tps.liveOutput)}|${Math.floor(elapsed / ANIMATION_TICK_MS)}|${tps.liveSpeed?.toFixed(1)}|${speedWave.frame()}`;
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
		const active = needsLiveUpdates();
		if (active) startLiveUpdates();
		else stopLiveUpdates();

		const now = Date.now();
		speedWave.update(now, tps.liveSpeed);
		// 结束后已没有下一次节拍，必须保证终态重绘。
		if (active && now - lastRenderAt < RENDER_THROTTLE_MS) return;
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
		const { message } = event;
		if (message.role !== "assistant") return;
		const modelKey = message.provider && message.model ? JSON.stringify([message.provider, message.model]) : undefined;
		tps.startMessage(Date.now(), modelKey, message.usage?.output);

		// Anthropic 这类 provider 在 message_start 就会带回 input_tokens / cache_*。
		syncPrompt(message.usage);

		requestLiveRender();
	});

	pi.on("message_update", (event) => {
		const { message, assistantMessageEvent: streamEvent } = event;
		if (message.role !== "assistant" || tps.streamStartedAt === undefined) return;
		const delta = streamEvent.type === "text_delta" || streamEvent.type === "thinking_delta" || streamEvent.type === "toolcall_delta"
			? streamEvent.delta : undefined;
		tps.observe(Date.now(), delta, message.usage?.output, task.running ? task.startedAt : undefined);
		syncPrompt(message.usage);
		requestLiveRender();
	});

	pi.on("message_end", (event) => {
		const { message } = event;
		if (message.role === "assistant" && tps.streamStartedAt !== undefined) {
			const { stopReason, usage } = message;
			const measurable = task.running && stopReason !== "aborted" && stopReason !== "error" && stopReason !== "deferred";
			const output = tps.endMessage(usage?.output, measurable);
			syncPrompt(usage);
			// 只在本轮 agent 运行中落账，避免历史回放污染数字。
			if (task.running) turn.output += output;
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
		tps.startTurn();

		requestLiveRender();
	});

	const endTask = () => {
		if (!task.running) return;
		task.endedAt = Date.now();
		task.running = false;
		tps.stopStreaming();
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
					theme,
					tps,
					task,
					turn,
					() => contextTokens,
					speedWave.frame,
					openFiles ? () => openFiles(ctx) : undefined,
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
