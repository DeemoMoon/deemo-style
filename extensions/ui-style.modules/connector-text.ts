/**
 * 块正文的「⎿ 连接符」拼行：把源行按宽度换行/截断、给每行加缩进与连接符。
 *
 * 拆自 `text.ts`：这是**块视觉**的一部分（连接符几何与内容宽度口径在 `theme.ts`），
 * 与数字格式化无关。
 */

import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
	PREVIEW_CONNECTOR_FIRST,
	PREVIEW_CONNECTOR_REST,
	UI_INDENT,
} from "./theme.ts";

/** `⎿` 连接符行拼装的选项。 */
interface ConnectorLineOptions {
	/** 终端可用宽度（外层组件的 width）。 */
	width: number;
	/** 块缩进，默认 UI_INDENT。 */
	indent?: string;
	/** 连接符前的额外嵌套前缀（子代理块用）。 */
	nest?: string;
	/** 首行前缀，默认 PREVIEW_CONNECTOR_FIRST。 */
	first?: string;
	/** 续行前缀，默认 PREVIEW_CONNECTOR_REST。 */
	rest?: string;
	/** 续行在 rest 之后额外挂的等宽前缀（任务引号 hang）。 */
	hang?: string;
	/** 显式内容宽度；默认 width - indent - nest - rest - hang。 */
	contentWidth?: number;
	/** true：按宽度换行；false：按宽度截断。默认换行。 */
	wrap?: boolean;
	/** 截断时的省略号，默认 "…"。 */
	ellipsis?: string;
	/** 首行是否使用 first；false 时所有行都用 rest。 */
	useFirst?: boolean;
	/** 在换行/截断前对整条源行着色。 */
	style?: (line: string) => string;
	/** 在换行/截断后对每个 segment 着色。 */
	styleSegment?: (segment: string, first: boolean) => string;
}

/**
 * 把一段文本铺成「首行 ⎿ / 续行等宽前缀」的行。
 *
 * 工具面板、思考块、技能横幅、子代理块、摘要块都在做同一件事：先扣掉缩进和
 * 连接符宽度，再按剩余宽度 wrap/truncate，最后拼前缀。抽在这里，各处只传
 * 自己的前缀、宽度预算和着色函数。
 */
export function connectorLines(
	source: string | readonly string[],
	options: ConnectorLineOptions,
): string[] {
	const {
		width,
		indent = UI_INDENT,
		nest = "",
		first = PREVIEW_CONNECTOR_FIRST,
		rest = PREVIEW_CONNECTOR_REST,
		hang = "",
		wrap = true,
		ellipsis = "…",
		useFirst = true,
		style,
		styleSegment,
	} = options;
	const bodyPrefix = `${indent}${nest}`;
	const contentWidth = options.contentWidth ?? Math.max(
		1,
		width - visibleWidth(bodyPrefix) - visibleWidth(rest) - visibleWidth(hang),
	);
	const sourceLines = typeof source === "string" ? source.split("\n") : source;
	const lines: string[] = [];
	let firstLine = true;
	for (const sourceLine of sourceLines) {
		const styled = style ? style(sourceLine) : sourceLine;
		const segments = wrap
			? wrapTextWithAnsi(styled, contentWidth)
			: [truncateToWidth(styled, contentWidth, ellipsis)];
		for (const segment of segments) {
			const prefix = firstLine && useFirst ? first : rest + hang;
			const text = styleSegment ? styleSegment(segment, firstLine) : segment;
			lines.push(`${bodyPrefix}${prefix}${text}`);
			firstLine = false;
		}
	}
	return lines;
}
