/**
 * 共享块标题视图：`图标␣名称[␣目标] · ⏱ 耗时 · N 行`。
 *
 * 工具面板、思考块、技能横幅都该从这里取标题（`blockTitle()` 只管上色与扫光，
 * 这里管**排版与降级**）：
 *   - 目标由 `tool-target.ts` 的纯函数取数与格式化；
 *   - 宽度不够时按 **行数 → 耗时 → 截短目标 → 去掉目标** 的顺序退化；
 *   - 任何宽度都不输出超宽行（最终还有 `CachedView` 的截宽兜底）。
 *
 * 错误态只由调用方传 `error: true`：标题末尾加 ` ✗`，**文案与类别色都不变**。
 */

import { visibleWidth } from "@earendil-works/pi-tui";
import {
	ICON_CLOCK,
	UI_INDENT,
	UI_INDENT_WIDTH,
} from "./theme.ts";
import type { Rgb } from "./theme.ts";
import { blockTitle } from "./block-clock.ts";
import { shimmerFrame } from "./motion.ts";
import { CachedView } from "./tail.ts";
import { targetText } from "./tool-target.ts";
import type { ToolTarget } from "./tool-target.ts";

/** 目标全文的排版预算：只做 home 缩写 / 空白折叠，不做截断。 */
const FULL_TARGET_BUDGET = 10_000;

/** 截短目标至少要留下的列数：比这更窄就整个去掉（省得只剩一个 "…"）。 */
const MIN_TARGET_WIDTH = 3;

export interface BlockHeaderSpec {
	/** 前缀图标；"" 或 undefined 表示不带。 */
	icon?: string;
	label: string;
	/** 类别色（工具：内置 / 注册；后续思考、技能各有自己的类别色）。 */
	accent: Rgb;
	target?: ToolTarget;
}

/** 标题行的元数据（都是可选：没有就不占宽度）。 */
export interface BlockHeaderParts {
	clock?: string;
	lines?: string;
}

/** 降级后实际画出来的标题内容。 */
export interface BlockHeaderLayout {
	target?: string;
	clock?: string;
	lines?: string;
}

export interface BlockHeaderRenderOptions {
	/** running 时整行扫光（需要 startedAt）。 */
	running: boolean;
	startedAt?: number;
	/** 错误：只在标题末尾加 ` ✗`，不改文案、不改类别色。 */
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

/**
 * 按宽度决定标题里留什么：**行数 → 耗时 → 截短目标 → 去掉目标**。
 *
 * 顺序的依据：`改哪个文件 / 跑了什么命令` 比 `几行 / 多久` 有用得多，所以目标
 * 最后才动；目标本身先截短再整个去掉，避免窄终端上出现只剩 "…" 的碎片。
 */
export function layoutBlockHeader(
	width: number,
	spec: BlockHeaderSpec,
	parts: BlockHeaderParts,
	options: { error?: boolean } = {},
): BlockHeaderLayout {
	const avail = Math.max(0, width - UI_INDENT_WIDTH);
	// 错误态末尾的 ` ✗` 也要占列：漏算会让标题在窄终端恰好超宽。
	const errorSuffix = options.error === true ? " ✗" : "";
	const headWidth = visibleWidth(headText(spec)) + visibleWidth(errorSuffix);
	const targetWidth = (target: string | undefined): number =>
		target === undefined ? 0 : 1 + visibleWidth(target);
	const fits = (layout: BlockHeaderLayout): boolean =>
		avail >=
		headWidth +
			targetWidth(layout.target) +
			metaWidth(layout.clock, (v) => ` · ${ICON_CLOCK} ${v}`) +
			metaWidth(layout.lines, (v) => ` · ${v}`);

	const target = spec.target;
	const full = target === undefined ? undefined : targetText(target, FULL_TARGET_BUDGET);
	const variants: BlockHeaderLayout[] = [];
	if (full !== undefined && target !== undefined) {
		variants.push({ target: full, clock: parts.clock, lines: parts.lines });
		variants.push({ target: full, clock: parts.clock });
		variants.push({ target: full });
		// 目标前的 1 个空格也算在预算里。
		const budget = avail - headWidth - 1;
		const short = budget >= MIN_TARGET_WIDTH ? targetText(target, budget) : undefined;
		if (short !== undefined && short !== full) variants.push({ target: short });
		variants.push({});
	} else {
		variants.push({ clock: parts.clock, lines: parts.lines });
		variants.push({ clock: parts.clock });
		variants.push({});
	}

	for (const variant of variants) if (fits(variant)) return variant;
	return {};
}

/** 把降级结果拼成一行（上色 / 扫光走 `blockTitle`）。 */
export function blockHeaderLine(
	spec: BlockHeaderSpec,
	layout: BlockHeaderLayout,
	options: BlockHeaderRenderOptions,
): string {
	const label = options.error ? `${spec.label} ✗` : spec.label;
	return blockTitle({
		icon: spec.icon,
		label: layout.target === undefined ? label : `${label} ${layout.target}`,
		accent: spec.accent,
		running: options.running,
		startedAt: options.startedAt,
		extras: [
			layout.clock === undefined ? undefined : `${ICON_CLOCK} ${layout.clock}`,
			layout.lines,
		],
	});
}

/**
 * 块标题视图（带缓存）：每帧现取「耗时 / 行数」，按宽度降级后画一行。
 *
 * 子类可以追加标题下的行（工具面板的“执行中…”）与它们影响缓存的字段。
 */
export class BlockHeaderView extends CachedView {
	private readonly spec: BlockHeaderSpec;
	private readonly getParts: () => BlockHeaderParts;
	private readonly options: BlockHeaderRenderOptions;
	/** cacheKey() 里现取、renderLines() 里复用，避免一帧内取两次。 */
	private currentParts: BlockHeaderParts = {};
	private currentFrame = 0;

	constructor(
		spec: BlockHeaderSpec,
		getParts: () => BlockHeaderParts,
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
		this.currentParts = this.getParts();
		this.currentFrame = this.options.running ? shimmerFrame(this.options.startedAt, now) : 0;
		return [
			this.options.running ? 1 : 0,
			this.options.error ? 1 : 0,
			this.spec.label,
			this.currentParts.clock ?? "",
			this.currentParts.lines ?? "",
			this.currentFrame,
			this.extraCacheKey(),
		].join("\u0000");
	}

	protected renderLines(width: number): string[] {
		const layout = layoutBlockHeader(width, this.spec, this.currentParts, {
			error: this.options.error,
		});
		return [
			UI_INDENT + blockHeaderLine(this.spec, layout, this.options),
			...this.extraLines(width),
		];
	}
}
