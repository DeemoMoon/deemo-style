/**
 * 工具面板的视图层：标题视图、组合视图、ls 圆角框与统一结果窗口。
 *
 * 这里只放「怎么画」，不放「什么时候画」——计时/状态结算/正文取法在 `panels.ts`
 * 的工具集里，`CachedView` 与连接符格式化在 `tail.ts` / `text.ts`。
 *
 * 面板标题规格（`PanelHeaderSpec`）与渲染状态（`PanelState`）也定义在这里：它们
 * 是所有面板视图与工厂共用的契约，放最低层避免互相 import。
 */

import { type Component, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import {
	PALETTE_TOOL_CORE,
	RESET_FG,
	sgr,
	UI_INDENT,
	UI_INDENT_WIDTH,
} from "./theme.ts";
import type { ThemeLike } from "./theme.ts";
import {
	runningLine,
} from "./connector-text.ts";
import type {
	TimerState,
} from "./block-clock.ts";
import type {
	KeyHintFn,
} from "./pi-shapes.ts";
import { CachedView, IndentedPreviewView } from "./tail.ts";
import { BlockHeaderView } from "./block-header.ts";
import { toolAccent } from "./tool-target.ts";
import type { ToolTarget } from "./tool-target.ts";

/** 工具框的内容高度（行）：运行中看过程、完成后看尾部，都不超过这个数。 */
/** 统一块内容窗口：运行中 4 尾行，完成态提示 + 3 尾行。 */
export const LIVE_PANEL_LINES = 4;
/**
 * 标题行是否带 “· N 行”。
 * 想严格只留「图标 + 标题 + 时钟 + 耗时」就把这里改成 false。
 */
const SHOW_LINE_COUNT = true;

/** 面板渲染状态：计时 + 完成后的行数。 */
export type PanelState = TimerState & {
	/** 完成后结果体的行数（给标题行的 “· N 行”）。 */
	resultLines?: number;
	/** 运行中是否已经有实时内容（有的话标题下方就不再打“执行中…”）。 */
	liveOutput?: boolean;
	/** 最近一帧 partial result 的清洗文本；由调用区统一内容窗口读取。 */
	liveText?: string;
	/** 当前块是否已创建调用区运行窗口；用于避免结果区再画第二份窗口。 */
	callWindow?: boolean;
};


/**
 * 面板标题的规格：所有工具面板（bash / codemode / read / write / edit /
 * grep / find / ls / powershell）共用同一张表。
 *
 * 标题行 = 共享块标题视图（`block-header.ts`）：`图标 + 工具名 · 时钟 + 耗时
 * · N 行`。target 由 `tool-target.ts` 按工具名 + args 现算后放入内容窗口（本规格只带工具名
 * 与显示名，避免同一件事写两遍）。
 */
export interface PanelHeaderSpec {
	/** 工具名（取目标与类别色用；与显示名分开，如 `ls` → `Ls`、`web_search` → `Search`）。 */
	toolName: string;
	icon: string;
	label: string;
	showClock: boolean;
}


/** 完成后的 “N 行”（运行中 / 无数据时不显示）。 */
function lineCountText(state: PanelState, _animating: boolean): string | undefined {
	if (!SHOW_LINE_COUNT) return undefined;
	const count = state.resultLines;
	return count !== undefined && count > 0 ? `${count} 行` : undefined;
}

/**
 * `PanelHeaderView` 的具名入参：避免多个位置参数漏传而无提示。
 * 与 `panel-kit.ts` 的 `panelHeader` 保持同一叫法（`spec` / `getDuration` / `state` / `running` / `theme` / `error`）。
 */
export interface PanelHeaderViewOptions {
	spec: PanelHeaderSpec;
	getDuration: () => string | undefined;
	state: PanelState;
	running: boolean;
	theme: ThemeLike;
	error?: boolean;
}

/**
 * 面板标题视图：共享块标题（图标 + 工具名 · 时钟 + 耗时 · N 行）+
 * running 时的“执行中”行。
 *
 * 扫光条件 = 时钟还活着（块已出现且尚未结束）。**不能**用
 * `isPartial && executionStarted`：`executionStarted` 要等参数流式结束、工具真正
 * 开跑才为 true（edit/write 的大参数要流几秒），那样扫光会比块出现晚两三秒才亮。
 * 计时口径本来就是「从块出现算起」，扫光跟它一致。
 */
export class PanelHeaderView extends BlockHeaderView {
	private readonly state: PanelState;
	private readonly running: boolean;
	private readonly theme: ThemeLike;

	constructor(options: PanelHeaderViewOptions) {
		const { spec, getDuration, state, running, theme, error = false } = options;
		const animating = state.startedAt !== undefined && state.endedAt === undefined;
		super(
			// 目标不进标题；panel-kit 会把完整目标放到内容窗口首部。
			{ icon: spec.icon, label: spec.label, accent: toolAccent(spec.toolName) },
			() => ({
				clock: spec.showClock ? getDuration() : undefined,
				lines: lineCountText(state, animating),
			}),
			{ running: animating, startedAt: state.startedAt, error },
		);
		this.state = state;
		this.running = running;
		this.theme = theme;
	}

	/** “执行中”行的有无也算状态：否则缓存会把占位行留到有内容之后。 */
	protected override extraCacheKey(): string {
		return this.running && this.state.liveOutput !== true ? "1" : "0";
	}

	/** 已经有实时内容时，标题下面不再重复一行“执行中…”。 */
	protected override extraLines(): string[] {
		return this.running && this.state.liveOutput !== true
			? [UI_INDENT + runningLine(this.theme)]
			: [];
	}
}


/**
 * renderCall 的组合视图：标题（+ 执行中行）+ 可选的正文体。
 *
 * write / edit / web 三个面板共用（原先叫 EditCallView，但只有 edit 用它，名不副实）。
 */
export class HeaderBodyView implements Component {
	private readonly header: Component;
	private readonly body?: Component;

	constructor(header: Component, body?: Component) {
		this.header = header;
		this.body = body;
	}

	invalidate(): void {
		this.header.invalidate();
		this.body?.invalidate();
	}

	render(width: number): string[] {
		// pi 1.6 起 `Component.render()` 返回 `readonly string[]`，容器在子组件未变时
		// 会**复用同一个数组**。这里始终新建：不把别人的数组原样交出去，
		// 免得以后有人在这个数组上原地改（那会让 pi 的 sameLines 走 a === b 快路径，
		// 判定"没变"→ 画面冻住）。
		const lines = this.header.render(width);
		return this.body ? [...lines, ...this.body.render(width)] : [...lines];
	}
}


/** ls 展开态的上限：目录可能有几千项，整段塞进 transcript 会让每帧重绘变慢。 */
const MAX_LS_SOURCE_LINES = 500;
const MAX_LS_VISUAL_LINES = 800;

/**
 * ls 结果的圆角虚线边框视图：╭╌╌╌╮ / ╎ 内容 ╎ / ╰╌╌╌╯，
 * 内容按预览行数折叠；出错时只把正文转红（边框保持内置工具族色）。
 */
export class LsBoxView extends CachedView {
	/** 源行数组（**不** join 成字符串：目录大时每帧 join+split 是白跑一趟）。 */
	private readonly sourceLines: readonly string[];
	private readonly isError: boolean;
	private readonly theme: ThemeLike;

	constructor(sourceLines: readonly string[], isError: boolean, theme: ThemeLike) {
		super();
		this.sourceLines = sourceLines;
		this.isError = isError;
		this.theme = theme;
	}

	protected override renderLines(outerWidth: number): string[] {
		const width = outerWidth - UI_INDENT_WIDTH;
		const borderColor = sgr(PALETTE_TOOL_CORE);
		if (width < 4) {
			// 窄到放不下边框：退化成一行纯文本。
			// 注意不能直接按字符切 output——里面可能带换行，切出来会在行中嵌换行符，
			// 后续 truncateToWidth 也收不住（pi 遇超宽行会报错停 TUI）。
			const firstLine = [...this.sourceLines].find((line) => line.trim() !== "")?.trim() ?? "";
			const label = firstLine || (this.isError ? "执行失败" : "(无输出)");
			return [`${UI_INDENT}${this.theme.fg(this.isError ? "error" : "text", label)}`];
		}

		const inner = width - 2;
		const contentWidth = Math.max(1, inner);
		const contentLines: string[] = [];
		const contentColor = this.isError ? "error" : "text";

		const hasContent = this.sourceLines.some((line) => line.trim() !== "");
		if (!hasContent) {
			const label = this.theme.fg(
				this.isError ? "error" : "muted",
				this.isError ? "执行失败" : "(无输出)",
			);
			for (const segment of wrapTextWithAnsi(label, contentWidth)) {
				contentLines.push(segment);
			}
		} else {
			// 只有展开态会走到这里（收起态是统一 4 行窗口）；大目录按源行/可视行封顶。
			const shown = this.sourceLines.slice(0, MAX_LS_SOURCE_LINES);
			for (const line of shown) {
				contentLines.push(
					...wrapTextWithAnsi(this.theme.fg(contentColor, line), contentWidth),
				);
			}
			const omitted = this.sourceLines.length - shown.length;
			if (omitted > 0) {
				contentLines.push(
					...wrapTextWithAnsi(
						this.theme.fg("muted", `… 还有 ${omitted} 行（输出过大，已截断）`),
						contentWidth,
					),
				);
			}
			if (contentLines.length > MAX_LS_VISUAL_LINES) {
				contentLines.length = MAX_LS_VISUAL_LINES;
				contentLines.push(
					...wrapTextWithAnsi(this.theme.fg("muted", "…（已截断）"), contentWidth),
				);
			}
		}

		const lines: string[] = [`${UI_INDENT}${borderColor}╭${"╌".repeat(inner)}╮${RESET_FG}`];
		for (const line of contentLines) {
			const padding = " ".repeat(Math.max(0, inner - visibleWidth(line)));
			lines.push(`${UI_INDENT}${borderColor}╎${RESET_FG}${line}${padding}${borderColor}╎${RESET_FG}`);
		}
		lines.push(`${UI_INDENT}${borderColor}╰${"╌".repeat(inner)}╯${RESET_FG}`);
		return lines;
	}
}


/** 结果区视图工厂：默认是 ⎿ 折叠预览；ls 换成圆角虚线框。 */
export type ResultView = (
	lines: string[],
	expanded: boolean,
	isError: boolean,
	theme: Theme,
	extra: {
		emptyLabel?: string;
		colorize?: (line: string) => string;
		keyHint?: KeyHintFn;
		target?: ToolTarget;
	},
) => Component;

export const previewView: ResultView = (lines, expanded, isError, theme, extra) =>
	new IndentedPreviewView(lines, expanded, isError, theme, extra);

/** ls 的正文由 LsBoxView 自己折叠/换行，这里只把源行还原成整段文本。 */
/** ls：展开时用圆角虚线框；收起时和其他工具一样用统一 4 行窗口。 */
// ls 只在展开态用圆角框（收起态一律走统一窗口，见 panelResultBody）。
export const lsView: ResultView = (lines, _expanded, isError, theme) =>
	new LsBoxView(lines, isError, theme);


