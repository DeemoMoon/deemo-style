/**
 * 共享块标题视图：`图标␣名称 · ⏱ 耗时 · N 行`。
 *
 * 工具面板、思考块、技能横幅都从这里取标题（`blockTitle()` 只管上色与扫光，
 * 这里管排版与降级）。工具 target 由内容窗口渲染，不重复进入标题；任何宽度都不输出超宽行。
 * 普通错误态追加错误红的 ` ✘`；结构化标题可带结束摘要和独立的可点击尾段，不改变类别色。
 */

import { visibleWidth, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import { ICON_CLOCK, UI_INDENT, UI_INDENT_WIDTH } from "./theme.ts";
import type { Rgb } from "./theme.ts";
import { blockTitle } from "./block-clock.ts";
import { shimmerFrame } from "./motion.ts";
import { CachedView } from "./tail.ts";

interface BlockHeaderSpec {
	/** 前缀图标；"" 或 undefined 表示不带。 */
	icon?: string;
	label: string;
	/** 类别色（工具：内置 / 注册；思考、技能各有自己的类别色）。 */
	accent: Rgb;
}

/** 标题行的元数据（都是可选：没有就不占宽度）。 */
export interface BlockHeaderParts {
	clock?: string;
	lines?: string;
	summary?: { text: string; compact?: string };
	action?: { text: string; compact?: string; open: () => void };
}

/** 降级后实际画出来的标题内容。 */
interface BlockHeaderLayout {
	clock?: string;
	lines?: string;
	summary?: string;
	action?: string;
	errorMark?: true;
}

interface BlockHeaderRenderOptions {
	/** running 时整行扫光（需要 startedAt）。 */
	running: boolean;
	startedAt?: number;
	/** 错误：在标题追加错误红的 ` ✘`，不改文案、不改类别色。 */
	error?: boolean;
}

/** 图标 + 名称（扫光与宽度计算都用这一份，避免两处各拼一次）。 */
function headText(spec: BlockHeaderSpec): string {
	return `${spec.icon ? `${spec.icon} ` : ""}${spec.label}`;
}

/** 一段元数据的宽度（含它前面的 ` · `）。 */
function metaWidth(value: string | undefined, text: (value: string) => string): number {
	return value === undefined ? 0 : visibleWidth(text(value));
}

/** 按宽度决定标题里留什么：正文行数 → 耗时 → 仅保留身份。 */
export function layoutBlockHeader(
	width: number,
	spec: BlockHeaderSpec,
	parts: BlockHeaderParts,
	options: { error?: boolean } = {},
): BlockHeaderLayout {
	const avail = Math.max(0, width - UI_INDENT_WIDTH);
	const errorMark = options.error === true && parts.summary === undefined;
	const headWidth = visibleWidth(headText(spec)) + (errorMark ? visibleWidth(" ✘") : 0);
	const withError = (layout: BlockHeaderLayout): BlockHeaderLayout => errorMark ? { ...layout, errorMark: true } : layout;
	const fits = (layout: BlockHeaderLayout): boolean =>
		avail >=
		headWidth +
			metaWidth(layout.clock, (v) => ` · ${ICON_CLOCK} ${v}`) +
			metaWidth(layout.lines, (v) => ` · ${v}`) +
			metaWidth(layout.summary, (v) => ` · ${v}`) +
			metaWidth(layout.action, (v) => ` · ${v}`);
	if (parts.summary || parts.action) {
		const clock = parts.clock;
		const fullSummary = parts.summary?.text;
		const shortSummary = parts.summary?.compact ?? fullSummary;
		for (const action of [parts.action?.text, parts.action?.compact ?? parts.action?.text]) {
			for (const variant of [
				{ clock, summary: fullSummary, action }, { clock, summary: shortSummary, action },
				{ summary: shortSummary, action }, { action },
			]) if (fits(variant)) return withError(variant);
		}
		// 入口放不下后仍尽量保留结束状态，否则只显示工具身份。
		return withError(fits({ summary: shortSummary }) ? { summary: shortSummary } : {});
	}
	const variants: BlockHeaderLayout[] = [
		{ clock: parts.clock, lines: parts.lines },
		{ clock: parts.clock },
		{},
	];
	return withError(variants.find(fits) ?? {});
}

/** 把降级结果拼成一行（上色 / 扫光走 `blockTitle`）；传 `now` 时选帧与扫光共用它。 */
export function blockHeaderLine(
	spec: BlockHeaderSpec,
	layout: BlockHeaderLayout,
	options: Pick<BlockHeaderRenderOptions, "running" | "startedAt"> & { now?: number },
): string {
	return blockTitle({
		icon: spec.icon,
		label: spec.label,
		accent: spec.accent,
		running: options.running,
		startedAt: options.startedAt,
		now: options.now,
		...(layout.errorMark ? { errorMark: true } : {}),
		extras: [
			layout.clock === undefined ? undefined : `${ICON_CLOCK} ${layout.clock}`,
			layout.lines,
			layout.summary,
			layout.action,
		],
	});
}

/**
 * 块标题视图（带缓存）：每帧现取「耗时 / 行数」，按宽度降级后画一行。
 * 技能横幅可追加标题下的预览与对应缓存字段；普通工具正文由自己的窗口渲染。
 */
export class BlockHeaderView extends CachedView {
	private readonly spec: BlockHeaderSpec;
	private readonly getParts: (now: number) => BlockHeaderParts;
	private readonly options: BlockHeaderRenderOptions;
	/** cacheKey() 里现取、renderLines() 里复用，避免一帧内取两次。 */
	private currentParts: BlockHeaderParts = {};
	private currentFrame = 0;
	private currentNow = 0;
	private actionRange?: { start: number; end: number; width: number };

	constructor(
		spec: BlockHeaderSpec,
		getParts: (now: number) => BlockHeaderParts,
		options: BlockHeaderRenderOptions,
	) {
		super();
		this.spec = spec;
		this.getParts = getParts;
		this.options = options;
	}

	/** 子类追加进缓存键的状态。 */
	protected extraCacheKey(): string {
		return "";
	}

	/** 子类追加在标题下的行。 */
	protected extraLines(_width: number): string[] {
		return [];
	}

	protected override cacheKey(now: number): string {
		// 本帧的选帧、耗时取数与扫光都用同一个 now（CachedView 传进来的 renderNow）。
		this.currentNow = now;
		this.currentParts = this.getParts(now);
		this.currentFrame = this.options.running ? shimmerFrame(this.options.startedAt, now) : 0;
		return [
			this.options.running ? 1 : 0,
			this.options.error ? 1 : 0,
			this.spec.label,
			this.currentParts.clock ?? "",
			this.currentParts.lines ?? "",
			this.currentParts.summary?.text ?? "",
			this.currentParts.summary?.compact ?? "",
			this.currentParts.action?.text ?? "",
			this.currentParts.action?.compact ?? "",
			this.currentFrame,
			this.extraCacheKey(),
		].join("\u0000");
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		const range = this.actionRange;
		if (!range || event.width !== range.width || event.type !== "click" || event.button !== "left"
			|| event.y !== 0 || event.x < range.start || event.x >= range.end) return undefined;
		const action = this.currentParts.action;
		if (!action) return undefined;
		action.open();
		return { handled: true };
	}

	protected renderLines(width: number): string[] {
		const layout = layoutBlockHeader(width, this.spec, this.currentParts, this.options);
		const line = UI_INDENT + blockHeaderLine(this.spec, layout, {
			running: this.options.running,
			startedAt: this.options.startedAt,
			now: this.currentNow,
		});
		const end = layout.action === undefined ? 0 : visibleWidth(line);
		this.actionRange = layout.action === undefined ? undefined : { start: end - visibleWidth(layout.action), end, width };
		return [line, ...this.extraLines(width)];
	}
}
