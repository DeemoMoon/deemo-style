/**
 * 工具面板的视图层：标题视图、组合视图、ls 圆角框、web 的参数行与结果窗口。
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
	ACCENT_GREEN,
	ICON_CLOCK,
	RESET_FG,
	sgr,
	UI_INDENT,
	UI_INDENT_WIDTH,
} from "./theme.ts";
import type { Rgb, ThemeLike } from "./theme.ts";
import { shimmerFrame } from "./motion.ts";
import {
	runningLine,
} from "./connector-text.ts";
import {
	blockTitle,
} from "./block-clock.ts";
import type {
	TimerState,
} from "./block-clock.ts";
import type {
	KeyHintFn,
} from "./pi-shapes.ts";
import { CachedView, IndentedPreviewView } from "./tail.ts";

/** 工具框的内容高度（行）：运行中看过程、完成后看尾部，都不超过这个数。 */
export const LIVE_PANEL_LINES = 3;
/**
 * 标题行是否带 “· N 行”。
 * 想严格只留「图标 + 标题 + 时钟 + 耗时」就把这里改成 false。
 */
const SHOW_LINE_COUNT = true;

/** 面板渲染状态：计时 + 完成后的行数。 */
export type PanelState = TimerState & {
	/** 完成后结果体的行数（给标题行的 “· N 行”）。 */
	resultLines?: number;
	/** 运行中是否已经有实时内容（有的话标题下方就不再打“执行中...”）。 */
	liveOutput?: boolean;
};


/**
 * 面板标题的规格：所有工具面板（bash / codemode / read / write / edit /
 * grep / find / ls / powershell）共用同一张表。
 *
 * 标题行只放「图标 + 工具名 + 时钟 + 耗时（+ 行数）」，**不再带摘要**：
 * 参数摘要（命令、路径、+N -M）都收起了，内容统一从第二行开始缩进显示。
 */
export interface PanelHeaderSpec {
	icon: string;
	label: string;
	accent: Rgb;
	showClock: boolean;
	/**
	 * 运行中/完成后用不同标题（「搜索中」→「搜索结果」）。
	 *
	 * 为什么不用一个固定名字：搜索/抓取是少数"过程名和结果名本来就不一样"的工具，
	 * `bash`/`read` 那种「工具名 + 耗时」就够了。回放的历史块（startedAt 缺失）
	 * 一律按已完成显示，不会闪一下"XX中"。
	 */
	labelWhen?: { running: string; done: string };
}


/** 面板标题视图：图标 + 着色工具名 + 时钟 + 耗时；running 时附“执行中”行。 */
export class PanelHeaderView extends CachedView {
	private readonly spec: PanelHeaderSpec;
	/** 每次 render 调用：执行中直接算当前耗时，无需定时器推动。 */
	private readonly getDuration: () => string | undefined;
	/** 渲染状态：`startedAt`/`endedAt` 决定扫光与耗时，`resultLines` 给标题加 “· N 行”。 */
	private readonly state: PanelState;
	/**
	 * 扫光条件 = 时钟还活着（块已出现且尚未结束）。
	 *
	 * **不能**用 `isPartial && executionStarted`：`executionStarted` 要等参数流式
	 * 结束、工具真正开跑才为 true（edit/write 的大参数要流几秒），那样扫光会比块
	 * 出现晚两三秒才亮。计时口径本来就是「从块出现算起」，扫光跟它一致。
	 */
	private readonly animating: boolean;
	private readonly running: boolean;
	private readonly error: boolean;
	private readonly theme: ThemeLike;
	/** cacheKey() 里现算、renderLines() 里复用，避免一帧内取两次时间。 */
	private currentDuration?: string;
	private currentFrame = 0;

	constructor(
		spec: PanelHeaderSpec,
		getDuration: () => string | undefined,
		state: PanelState,
		running: boolean,
		theme: ThemeLike,
		error = false,
	) {
		super();
		this.spec = spec;
		this.getDuration = getDuration;
		this.state = state;
		this.animating = state.startedAt !== undefined && state.endedAt === undefined;
		this.running = running;
		this.error = error;
		this.theme = theme;
	}

	/**
	 * 缓存键：running 状态 + 当前耗时 + 扫光相位。
	 *
	 * 耗时与相位都在这里现算：pi 的 requestRender（working spinner / 信息条 tick /
	 * 参数流式的 token 帧）会重新调用 render，因此数字跳动与标题扫光都靠已有帧带动，
	 * 块本身不需要定时器。
	 */
	protected override cacheKey(now: number): string {
		this.currentDuration = this.spec.showClock ? this.getDuration() : undefined;
		this.currentFrame = this.animating ? shimmerFrame(this.state.startedAt, now) : 0;
		return [
			this.running ? 1 : 0,
			this.running && this.state.liveOutput !== true ? 1 : 0,
			this.animating ? 1 : 0,
			this.error ? `${this.currentLabel()} ✗` : this.currentLabel(),
			this.currentDuration ?? "",
			this.currentFrame,
			this.lineCountText() ?? "",
		].join("\u0000");
	}

	/**
	 * 当前该显示哪个标题。
	 *
	 * `animating` = 块已出现且尚未结束（含参数流式阶段），比 `running`
	 * （= isPartial && executionStarted）更贴近"标题在扫光"的那个时刻，两者保持一致。
	 */
	private currentLabel(): string {
		const when = this.spec.labelWhen;
		if (when === undefined) return this.spec.label;
		return this.animating ? when.running : when.done;
	}

	/** 完成后的 “N 行”（运行中/无数据时不显示）。 */
	private lineCountText(): string | undefined {
		if (!SHOW_LINE_COUNT || this.animating) return undefined;
		const count = this.state.resultLines;
		return count !== undefined && count > 0 ? `${count} 行` : undefined;
	}

	protected renderLines(width: number): string[] {
		const duration = this.currentDuration;
		// 标题行：图标 + 工具名 + 时钟 + 耗时（+ 行数），整行扫光；统一走 blockTitle（C1）。
		// 降级由 layout() 负责（绝不输出超宽行），这里只负责组装与上色。
		const { clock, lines } = this.layout(width, duration);
		const line = blockTitle({
			icon: this.spec.icon,
			label: this.error ? `${this.currentLabel()} ✗` : this.currentLabel(),
			accent: this.spec.accent,
			running: this.animating,
			startedAt: this.state.startedAt,
			extras: [clock !== undefined ? `${ICON_CLOCK} ${clock}` : undefined, lines],
		});
		// 已经有实时内容时，标题下面不再重复一行“执行中...”
		const showRunning = this.running && this.state.liveOutput !== true;
		return showRunning ? [UI_INDENT + line, UI_INDENT + runningLine(this.theme)] : [UI_INDENT + line];
	}

	/**
	 * 标题行的宽度分配：只分配「时钟 / 行数」这两个元数据。
	 *
	 * 降级顺序：耗时 + 行数 → 只耗时 → 都不要（只剩图标 + 工具名）。
	 * 绝不输出超宽行（pi 遇到宽于终端的行会直接报错停掉 TUI）。
	 */
	private layout(
		width: number,
		duration: string | undefined,
	): { clock: string | undefined; lines: string | undefined } {
		const avail = Math.max(0, width - UI_INDENT_WIDTH);
		const headWidth = visibleWidth(`${this.spec.icon} ${this.currentLabel()}`);
		const lineCount = this.lineCountText();

		const variants: Array<{ clock: string | undefined; lines: string | undefined }> = [
			{ clock: duration, lines: lineCount },
			{ clock: duration, lines: undefined },
			{ clock: undefined, lines: undefined },
		];
		const metaWidth = (variant: { clock: string | undefined; lines: string | undefined }): number =>
			(variant.clock !== undefined ? visibleWidth(` · ${ICON_CLOCK} ${variant.clock}`) : 0) +
			(variant.lines !== undefined ? visibleWidth(` · ${variant.lines}`) : 0);

		for (const variant of variants) {
			if (avail >= headWidth + metaWidth(variant)) return variant;
		}
		return { clock: undefined, lines: undefined };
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
 * 内容按预览行数折叠；出错时只把正文转红（边框保持绿色）。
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
		const borderColor = sgr(ACCENT_GREEN);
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
			// 只有展开态会走到这里（收起态是 3 行尾窗）；大目录按源行/可视行封顶。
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
	extra: { emptyLabel?: string; colorize?: (line: string) => string; keyHint?: KeyHintFn },
) => Component;

export const previewView: ResultView = (lines, expanded, isError, theme, extra) =>
	new IndentedPreviewView(lines, expanded, isError, theme, extra);

/** ls 的正文由 LsBoxView 自己折叠/换行，这里只把源行还原成整段文本。 */
/** ls：展开时用圆角虚线框；收起时和其他工具一样用 3 行尾窗。 */
// ls 只在展开态用圆角框（收起态一律走 3 行尾窗，见 panelResultBody）。
export const lsView: ResultView = (lines, _expanded, isError, theme) =>
	new LsBoxView(lines, isError, theme);


