/**
 * 十九、历史问答视图的数据层与排版层（纯逻辑，可单测）
 *
 * 问题：主视图里问题与回复正文之间隔着思考块和工具块（折叠后每块仍占 4~13 行），
 * 一轮二十次工具调用就是一屏；想看"我问了什么、它答了什么"得在噪音里翻。
 *
 * 做法：只读列表——把当前分支切成**轮**（一条 user 消息 + 它引出的所有助手正文），
 * 思考与工具调用折成一行痕迹（只报次数），工具输出/思考正文整段不进列表。
 * 压缩摘要单独成条（不然压缩前的历史读起来像凭空断层）；分支摘要、自定义消息、
 * 系统消息、用量条目一律忽略。
 *
 * 这里只算「条目 → 行」，不碰 pi 的运行时：面板（`history-panel.ts`）负责取数与开浮层。
 * 渲染是**一次性的**：Markdown 实例渲完即丢，只留行字符串，关掉浮层就全部释放。
 */

import type { Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { cleanText } from "./ansi.ts";
import { fgToken, markdownThemeFor } from "./markdown-theme.ts";
import { overlayInnerWidthForTerminal } from "./overlay.ts";
import { GUTTER, ICON_ASSISTANT_MESSAGE, ICON_USER_MESSAGE, RESET_FG, SKY_BLUE } from "./theme.ts";
import { formatTokens } from "./text.ts";
import { transformUserMarkdown } from "./user-message.ts";

/** 默认只渲染最近多少轮（超过时按 `a` 才渲染全部）。 */
export const HISTORY_TURN_CAP = 60;
/** 阅读视图内宽上限：比其它面板（74/90）宽，读代码才够用。 */
export const HISTORY_MAX_INNER = 110;
/** 压缩摘要的折叠行数（与摘要块块的 5 行窗口同口径）。 */
const SUMMARY_PREVIEW_LINES = 5;

/** 一轮问答。 */
export interface HistoryTurn {
	kind: "turn";
	/** 从 1 开始的轮次（与 `session-stats` 的 `turnCount` 同口径）。 */
	no: number;
	/** 用户消息里的文本（块数组只取 text 块）。 */
	question: string;
	/** 助手正文分段（同一轮内多条 assistant 消息、同一条消息的多个 text 块都按顺序并入）。 */
	segments: string[];
	/** 这一轮里助手发起过多少次工具调用。 */
	toolCalls: number;
	/** 这一轮里出现过几段思考。 */
	thoughtRuns: number;
	/** 用户消息的时间戳（ISO 字符串，取不到就没有）。 */
	at?: string;
}

/** 压缩分隔条目。 */
export interface HistoryCompaction {
	kind: "compaction";
	summary: string;
	tokensBefore?: number;
}

export type HistoryItem = HistoryTurn | HistoryCompaction;

/** `buildHistoryItems` 的结果：条目 + 总轮数（截断后总轮数仍然要用）。 */
export interface HistoryDoc {
	items: HistoryItem[];
	turns: number;
}

export interface HistoryRenderOptions {
	/** 内容宽度（不含浮层边框）。 */
	width: number;
	/** pi 的主题（正文的 Markdown 配色由它拼出，与主视图同一套 token）。 */
	theme: Theme;
	/** 总轮数，用于 `3/12` 这样的轮次头。 */
	turns: number;
}

export interface HistoryRenderResult {
	lines: string[];
	/** 每轮轮次头所在的行号（`n`/`p` 跳转的锚点）。 */
	turnStarts: number[];
}

/** 一条消息里的文本（字符串或块数组；块数组只取 `type:"text"`）。 */
function textOf(content: unknown): string {
	if (typeof content === "string") return cleanText(content);
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		const item = block as { type?: unknown; text?: unknown };
		if (item?.type !== "text" || typeof item.text !== "string") continue;
		parts.push(item.text);
	}
	return cleanText(parts.join("\n"));
}

/** 轮次头里的时间（本地 HH:MM；取不到时间戳就回空串）。 */
function clockOf(at: string | undefined): string {
	if (!at) return "";
	const date = new Date(at);
	if (Number.isNaN(date.getTime())) return "";
	return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/**
 * 把分支条目切成问答列表。
 *
 * - 一条 user 消息开一轮，其后的 assistant 正文与计数都归这一轮；
 * - 下一条 user 消息开新轮；压缩条目单独成条、不属于任何一轮；
 * - 其余条目（system / toolResult / 分支摘要 / 自定义消息 / 用量 / 上下文编辑）不进列表。
 */
export function buildHistoryItems(entries: readonly unknown[]): HistoryDoc {
	const items: HistoryItem[] = [];
	let current: HistoryTurn | undefined;
	let turns = 0;

	for (const raw of entries) {
		const entry = raw as {
			type?: unknown;
			timestamp?: unknown;
			summary?: unknown;
			tokensBefore?: unknown;
			message?: { role?: unknown; content?: unknown };
		};
		if (!entry || typeof entry !== "object") continue;

		if (entry.type === "compaction") {
			const summary = typeof entry.summary === "string" ? cleanText(entry.summary) : "";
			items.push({
				kind: "compaction",
				summary,
				tokensBefore: typeof entry.tokensBefore === "number" ? entry.tokensBefore : undefined,
			});
			continue;
		}
		if (entry.type !== "message") continue;

		const role = entry.message?.role;
		if (role === "user") {
			turns += 1;
			current = {
				kind: "turn",
				no: turns,
				question: textOf(entry.message?.content),
				segments: [],
				toolCalls: 0,
				thoughtRuns: 0,
				at: typeof entry.timestamp === "string" ? entry.timestamp : undefined,
			};
			items.push(current);
			continue;
		}
		if (role !== "assistant") continue;

		// 助手消息出现在任何 user 消息之前（极少见）也要有个归属，否则正文会丢。
		if (!current) {
			turns += 1;
			current = {
				kind: "turn",
				no: turns,
				question: "",
				segments: [],
				toolCalls: 0,
				thoughtRuns: 0,
				at: typeof entry.timestamp === "string" ? entry.timestamp : undefined,
			};
			items.push(current);
		}

		const blocks = entry.message?.content;
		if (!Array.isArray(blocks)) {
			const text = textOf(blocks);
			if (text) current.segments.push(text);
			continue;
		}
		for (const block of blocks) {
			const item = block as { type?: unknown; text?: unknown };
			if (item?.type === "text" && typeof item.text === "string") {
				const text = cleanText(item.text);
				if (text) current.segments.push(text);
			} else if (item?.type === "toolCall") {
				current.toolCalls += 1;
			} else if (item?.type === "thinking") {
				current.thoughtRuns += 1;
			}
		}
	}

	return { items, turns };
}

/** 痕迹行：只报次数，数字为 0 的整段省略；两者都 0 时返回空串（不显示这一行）。 */
export function historyTraceLine(toolCalls: number, thoughtRuns: number): string {
	const parts: string[] = [];
	if (toolCalls > 0) parts.push(`${toolCalls} 次工具调用`);
	if (thoughtRuns > 0) parts.push(`${thoughtRuns} 段思考`);
	return parts.length > 0 ? `⋯ ${parts.join(" · ")}` : "";
}

/**
 * 只保留最近的 `cap` 轮（压缩条目跟着它所在的区间走）。
 *
 * 返回丢掉的**轮数**：轮数没超上限时原样返回、`droppedTurns` 为 0。
 */
export function capHistoryItems(
	items: readonly HistoryItem[],
	cap: number,
): { items: HistoryItem[]; droppedTurns: number } {
	const turns = items.reduce((count, item) => count + (item.kind === "turn" ? 1 : 0), 0);
	if (turns <= cap) return { items: [...items], droppedTurns: 0 };
	if (cap <= 0) return { items: [], droppedTurns: turns };
	let kept = 0;
	let start = items.length;
	for (let i = items.length - 1; i >= 0; i -= 1) {
		if (items[i]!.kind !== "turn") continue;
		kept += 1;
		start = i;
		if (kept >= cap) break;
	}
	return { items: items.slice(start), droppedTurns: turns - kept };
}

/** 阅读视图内宽：跟着终端走，上限 110（对契约「上限 90」的显式例外）。 */
export function historyInnerWidth(terminalCols: number): number {
	return overlayInnerWidthForTerminal(terminalCols, HISTORY_MAX_INNER);
}

/**
 * 条目 → 内容行（不含浮层边框）。
 *
 * 样式照搬主视图的两套消息样式（颜色/加粗/图标同源）：
 *   问题 = `U+E370` 图标 + 黄色加粗（代码块/表格不加粗，走 `transformUserMarkdown`）；
 *   回复 = `U+E22C` 天蓝图标 + 悬挂缩进到第 2 列（正文不加粗）。
 * 轮次头只留 dim 的 `3/12 · 14:05`（旧版前面那个 `❯` 是输入框符号，去掉免得混淆）。
 *
 * Markdown 实例只活在一次渲染里，行字符串留下来给浮层滚动切片（关闭即释放）。
 */
export function renderHistoryItems(
	items: readonly HistoryItem[],
	options: HistoryRenderOptions,
): HistoryRenderResult {
	const width = Math.max(20, Math.floor(options.width));
	const theme = options.theme;
	const markdownTheme = markdownThemeFor(theme);
	const muted = (text: string) => fgToken(theme, "muted", text);
	const ruleColor = (text: string) => fgToken(theme, "borderMuted", text);
	/** 消息正文的可用宽度：两边都留出图标/悬挂缩进那一列。 */
	const bodyWidth = Math.max(1, width - GUTTER);

	/**
	 * 分区线：`─── 4/6 · 11:06 ─────────`（整宽，颜色走 `borderMuted`，比正文暗）。
	 *
	 * 轮次头和分隔线合并成一行——多一条空行治不了"段内空行与轮间空行长得一样"
	 * 的问题，一条线才是真的分界。
	 */
	const divider = (label: string, glyph: string): string => {
		const head = `${glyph.repeat(3)} ${label} `;
		const fill = Math.max(0, width - visibleWidth(head));
		return ruleColor(`${head}${glyph.repeat(fill)}`);
	};
	const indent = " ".repeat(GUTTER);
	const userColor = (text: string) => fgToken(theme, "userMessageText", text);

	/** 渲染 Markdown 到 bodyWidth，再按消息族规则加图标/悬挂缩进。 */
	const renderBlock = (source: string, firstPrefix: string, style: { color: (text: string) => string } | undefined): string[] => {
		const rendered = new Markdown(source, 0, 0, markdownTheme, style).render(bodyWidth);
		return rendered.map((line, index) => {
			const body = truncateToWidth(line, bodyWidth, "");
			return truncateToWidth(`${index === 0 ? firstPrefix : indent}${body}`, width, "");
		});
	};

	const lines: string[] = [];
	const turnStarts: number[] = [];

	for (const item of items) {
		if (lines.length > 0) lines.push("");

		if (item.kind === "compaction") {
			const detail =
				item.tokensBefore !== undefined && item.tokensBefore > 0
					? ` · 压缩前 ${formatTokens(item.tokensBefore)} tok`
					: "";
			// 不是一轮：用虚线区分（实线 = 轮与轮，虚线 = 压缩分隔）。
			lines.push(divider(`⛁ 压缩摘要${detail}`, "┄"));
			// 压缩摘要不是消息，仍按整宽排（不加图标）。
			const summary = new Markdown(item.summary, 0, 0, markdownTheme).render(width);
			const summaryLines = summary.map((line) => truncateToWidth(line, width, ""));
			lines.push(...summaryLines.slice(0, SUMMARY_PREVIEW_LINES));
			const remaining = summaryLines.length - SUMMARY_PREVIEW_LINES;
			if (remaining > 0) lines.push(muted(`⋯ 还有 ${remaining} 行摘要`));
			continue;
		}

		turnStarts.push(lines.length);
		const clock = clockOf(item.at);
		lines.push(divider(`${item.no}/${options.turns}${clock ? ` · ${clock}` : ""}`, "─"));

		if (item.question) {
			// `withIcon=false`：这里自己放图标，才能让续行也挂到第 2 列。
			const source = transformUserMarkdown(item.question, false, false);
			// 图标后的空格要一起染色：PUA 字形在 CJK 终端可能按 2 列渲染，
			// 空格留在默认色会露出半截白（与 assistant.ts 的 ASSISTANT_PREFIX 同理）。
			lines.push(...renderBlock(source, userColor(`${ICON_USER_MESSAGE} `), { color: userColor }));
		}
		const trace = historyTraceLine(item.toolCalls, item.thoughtRuns);
		if (trace) lines.push(`${indent}${muted(trace)}`);

		if (item.segments.length === 0) {
			lines.push(`${indent}${muted("（还没有回复）")}`);
			continue;
		}
		// 同一轮的正文段合并成一个块：图标只出现在第一行，其余行统一悬挂缩进。
		const assistantIcon = `${SKY_BLUE}${ICON_ASSISTANT_MESSAGE} ${RESET_FG}`;
		lines.push(...renderBlock(item.segments.join("\n\n"), assistantIcon, undefined));
	}

	return { lines, turnStarts };
}
