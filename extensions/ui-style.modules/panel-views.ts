/** 工具块的正文外观；生命周期决策在 panel-kit.ts。 */
import { truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";
import { connectorLines } from "./connector-text.ts";
import { contentWindowRows, contentWindowTailRows } from "./content-window.ts";
import { CachedView } from "./tail.ts";
import {
	contentWidthOf, PALETTE_TOOL_CORE, PREVIEW_CONNECTOR_FIRST, PREVIEW_CONNECTOR_REST,
	RESET_FG, sgr, UI_INDENT, UI_INDENT_WIDTH, type ThemeLike,
} from "./theme.ts";
import { targetText, type ToolTarget } from "./tool-target.ts";

/** 组合调用区的标题与正文；单个子代理也用它组合自己的视图。 */
export class HeaderBodyView implements Component {
	private readonly header: Component;
	private readonly body: Component | (() => Component);

	constructor(header: Component, body: Component | (() => Component)) {
		this.header = header;
		this.body = body;
	}

	invalidate(): void {
		this.header.invalidate();
		this.bodyView().invalidate();
	}

	render(width: number): string[] {
		return [...this.header.render(width), ...this.bodyView().render(width)];
	}

	private bodyView(): Component {
		return typeof this.body === "function" ? this.body() : this.body;
	}
}

interface ToolBody {
	text: string;
	isError?: boolean;
	muted?: boolean;
	colorize?: (line: string) => string;
	/** 按源行逐行着色（首行可能为目标行）；设置后正文行不再套用 colorize。 */
	lineStyle?: (line: string, index: number, isTarget: boolean) => string;
}

interface ToolBodyOptions {
	target?: ToolTarget;
	running: boolean;
	expanded: boolean;
	expandedBox?: true;
	skipEmptyLines?: boolean;
	hint?: (hidden: number) => string;
	/** 只有同一视图继续接收 partial 时会变化；已完成正文的视图固定。 */
	version?: () => number;
	/** 文本已是完整行（对齐/着色）：只拼连接符，不折行、不套目标/光标/尾窗。 */
	preformatted?: true;
	/** 运行中按统一动画节拍刷新缓存（结构化状态行的旋转标记）。 */
	animated?: boolean;
}

export class ToolBodyView extends CachedView {
	private readonly source: (now: number, width: number) => ToolBody;
	private readonly theme: ThemeLike;
	private readonly options: ToolBodyOptions;

	constructor(source: (now: number, width: number) => ToolBody, theme: ThemeLike, options: ToolBodyOptions) {
		super();
		this.source = source;
		this.theme = theme;
		this.options = options;
	}

	protected override cacheKey(now: number): string {
		const version = this.options.version?.() ?? 0;
		return this.options.animated ? `${this.tick(now)}\u0000${version}` : String(version);
	}

	protected renderLines(width: number): string[] {
		const { running, expanded, expandedBox, skipEmptyLines, hint, target, preformatted } = this.options;
		const { text, isError, muted, colorize, lineStyle } = this.source(this.renderNow, width);
		if (preformatted) return connectorLines(text.split("\n"), { width, wrap: false });
		const style = (line: string): string => {
			if (isError) return this.theme.fg("error", line);
			if (muted) return this.theme.fg("muted", line);
			return colorize ? colorize(line) : this.theme.fg("text", line);
		};
		if (expanded && expandedBox) return renderLsBox(width, target, text, style, this.theme);

		const cursor = running && !expanded;
		const contentWidth = contentWidthOf(width, { extra: cursor ? 1 : 0 });
		const label = target === undefined ? undefined : targetText(target, contentWidth);
		const source = label === undefined ? text : text === "" ? label : `${label}\n${text}`;
		const styledSource = lineStyle === undefined
			? source
			: source.split("\n").map((line, index) => lineStyle(line, index, index === 0 && label !== undefined)).join("\n");
		const contentStyle = lineStyle === undefined ? style : (line: string) => (isError || muted ? style(line) : line);
		// 收起时只给实际可见的几行着色；展开态先着色再折行，保留 diff 续行的颜色。
		const tailRows = running && !expanded
			? contentWindowTailRows(styledSource, contentWidth, { skipEmptyLines })
			: undefined;
		const window = tailRows === undefined
			? contentWindowRows(styledSource, contentWidth, {
				running, expanded, skipEmptyLines: !expanded && skipEmptyLines, hint, style: expanded ? contentStyle : undefined,
			})
			: undefined;
		const windowRows = tailRows ?? window?.rows ?? [];
		const body = expanded ? windowRows : windowRows.map(contentStyle);
		const windowHint = window?.hint;
		const rows = windowHint === undefined ? body : [this.theme.fg("muted", windowHint), ...body];
		const lines = rows.map((row, index) => `${UI_INDENT}${index === 0 ? PREVIEW_CONNECTOR_FIRST : PREVIEW_CONNECTOR_REST}${row}`);
		if (cursor && lines.length > 0) {
			const last = lines.length - 1;
			lines[last] = truncateToWidth(lines[last]!, Math.max(0, width - 1), "") + this.theme.fg("dim", "▍");
		}
		return lines;
	}
}

/** ls 展开保留圆角框及大目录上限；目标也进入同一个框。 */
const MAX_LS_SOURCE_LINES = 500;
const MAX_LS_VISUAL_LINES = 800;

function renderLsBox(
	outerWidth: number,
	target: ToolTarget | undefined,
	text: string,
	style: (line: string) => string,
	theme: ThemeLike,
): string[] {
	const width = outerWidth - UI_INDENT_WIDTH;
	const inner = Math.max(1, width - 2);
	const label = target === undefined ? undefined : targetText(target, width < 4 ? Math.max(1, width) : inner);
	if (width < 4) return [UI_INDENT + style(label ?? text.split("\n", 1)[0] ?? "")];

	const border = sgr(PALETTE_TOOL_CORE);
	const rows = label === undefined ? [] : wrapTextWithAnsi(style(label), inner);
	const source = text === "" ? [] : text.split("\n");
	const shown = Math.min(source.length, MAX_LS_SOURCE_LINES);
	for (let i = 0; i < shown && rows.length <= MAX_LS_VISUAL_LINES; i++) {
		rows.push(...wrapTextWithAnsi(style(source[i]!), inner));
	}
	if (rows.length > MAX_LS_VISUAL_LINES) {
		rows.length = MAX_LS_VISUAL_LINES;
		rows.push(...wrapTextWithAnsi(theme.fg("muted", "…（已截断）"), inner));
	} else if (shown < source.length) {
		rows.push(...wrapTextWithAnsi(theme.fg("muted", `… 还有 ${source.length - shown} 行（输出过大，已截断）`), inner));
	}
	const horizontal = "╌".repeat(inner);
	return [
		`${UI_INDENT}${border}╭${horizontal}╮${RESET_FG}`,
		...rows.map((row) => `${UI_INDENT}${border}╎${RESET_FG}${row}${" ".repeat(Math.max(0, inner - visibleWidth(row)))}${border}╎${RESET_FG}`),
		`${UI_INDENT}${border}╰${horizontal}╯${RESET_FG}`,
	];
}
