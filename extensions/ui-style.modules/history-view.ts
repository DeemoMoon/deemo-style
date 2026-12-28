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
import { Markdown, truncateToWidth, visibleWidth, type MarkdownTheme } from "@earendil-works/pi-tui";
import { cleanText } from "./ansi.ts";
import { fgToken, markdownThemeFor } from "./markdown-theme.ts";
import { overlayInnerWidthForTerminal } from "./overlay.ts";
import { CARMINE_ON_DARK_RGB, CARMINE_ON_LIGHT_RGB, GUTTER, ICON_ASSISTANT_MESSAGE, ICON_USER_MESSAGE, PALETTE_ACCENT, RESET_FG, sgr } from "./theme.ts";
import { formatTokens, promptTokens } from "./text.ts";
import { transformUserMarkdown } from "./user-message.ts";
import { themePaletteAppearance } from "./pi-host.ts";

/** 默认只渲染最近多少轮（超过时按 `a` 才渲染全部）。 */
export const HISTORY_TURN_CAP = 60;
/** 阅读视图内宽上限：比其它面板（74/90）宽，读代码才够用。 */
export const HISTORY_MAX_INNER = 110;
/** 压缩摘要的折叠行数（历史问答视图保持原有 5 行口径）。 */
const SUMMARY_PREVIEW_LINES = 5;

/** 一轮问答。 */
interface HistoryTurn {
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
	/** 该轮最后一次请求的输入 token（prompt，含缓存读写）；未知则 undefined。 */
	inputTokens?: number;
	/** 该轮各次请求的输出 token 之和；没拿到用量则 undefined。 */
	outputTokens?: number;
	/** 该轮耗时（问题 → 最后一条助手消息，含工具执行），毫秒；取不到时间戳则 undefined。 */
	durationMs?: number;
}

/**
 * 未配对的助手消息（早于任何 user 消息）。
 *
 * 保留正文、时间与用量，但它不是一轮：不占轮号、不计入最近 60 轮上限、
 * 也不作为 `n`/`p` 的跳轮锚点。轮次口径与 `session-stats` 一样只数 user 消息。
 */
interface HistoryUnpairedAssistant {
	kind: "unpaired";
	/** 助手正文分段（同一组未配对 assistant 消息按顺序并入）。 */
	segments: string[];
	toolCalls: number;
	thoughtRuns: number;
	/** 第一条未配对助手消息的时间戳（ISO 字符串，取不到就没有）。 */
	at?: string;
	/** 最后一次请求的输入 token；未知则 undefined。 */
	inputTokens?: number;
	/** 各次请求的输出 token 之和；没拿到用量则 undefined。 */
	outputTokens?: number;
	/** 首条到末条未配对助手消息的耗时，毫秒；取不到时间戳则 undefined。 */
	durationMs?: number;
}

/** 压缩分隔条目。 */
interface HistoryCompaction {
	kind: "compaction";
	summary: string;
	tokensBefore?: number;
}

export type HistoryItem = HistoryTurn | HistoryUnpairedAssistant | HistoryCompaction;

/** `buildHistoryItems` 的结果：条目 + 总轮数（截断后总轮数仍然要用）。 */
interface HistoryDoc {
	items: HistoryItem[];
	turns: number;
}

interface HistoryRenderOptions {
	/** 内容宽度（不含浮层边框）。 */
	width: number;
	/** pi 的主题（正文的 Markdown 配色由它拼出，与主视图同一套 token）。 */
	theme: Theme;
	/** 当前会话的链接策略；不影响其它 Markdown 视图。 */
	links?: Pick<MarkdownTheme, "resolveLink" | "showLinkUrls">;
	/** 总轮数，用于「第 3 轮 · 共 12 轮」。 */
	turns: number;
	/** 当前时间（毫秒），用于「今天 / 昨天」判断；测试注入固定值。 */
	now?: number;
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
 * - 任何 user 之前的孤立 assistant 单独成“未配对”条目，不占轮次与锚点；
 * - 其余条目（system / toolResult / 分支摘要 / 自定义消息 / 用量 / 上下文编辑）不进列表。
 */
export function buildHistoryItems(entries: readonly unknown[]): HistoryDoc {
	const items: HistoryItem[] = [];
	let current: HistoryTurn | HistoryUnpairedAssistant | undefined;
	let turns = 0;
	/** 当前轮的用量/耗时累计（换轮时清空、收尾时写回 current）。 */
	let inputTokens: number | undefined;
	let outputTokens = 0;
	let sawUsage = false;
	let startMs: number | undefined;
	let lastAssistantMs: number | undefined;

	const resetSpend = (atMs: number | undefined): void => {
		inputTokens = undefined;
		outputTokens = 0;
		sawUsage = false;
		startMs = atMs;
		lastAssistantMs = undefined;
	};
	const finalizeSpend = (): void => {
		if (!current) return;
		if (sawUsage) {
			current.inputTokens = inputTokens;
			current.outputTokens = outputTokens;
		}
		if (startMs !== undefined && lastAssistantMs !== undefined && lastAssistantMs >= startMs) {
			current.durationMs = lastAssistantMs - startMs;
		}
	};
	const timeOf = (value: unknown): number | undefined => {
		if (typeof value !== "string") return undefined;
		const ms = new Date(value).getTime();
		return Number.isNaN(ms) ? undefined : ms;
	};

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
			finalizeSpend();
			turns += 1;
			resetSpend(timeOf(entry.timestamp));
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

		// 孤立助手消息（早于任何 user）：保留正文/时间/用量，但不占轮次与锚点。
		if (!current) {
			finalizeSpend();
			resetSpend(timeOf(entry.timestamp));
			current = {
				kind: "unpaired",
				segments: [],
				toolCalls: 0,
				thoughtRuns: 0,
				at: typeof entry.timestamp === "string" ? entry.timestamp : undefined,
			};
			items.push(current);
		}

		const usage = (entry.message as { usage?: unknown } | undefined)?.usage as
			| { input?: number; output?: number; cacheRead?: number; cacheWrite?: number }
			| undefined;
		if (usage) {
			sawUsage = true;
			// 输入取**最后一次**请求的 prompt（每次请求都是整个上下文，相加会骗人）。
			inputTokens = promptTokens(usage);
			outputTokens += typeof usage.output === "number" ? usage.output : 0;
		}
		const assistantMs = timeOf(entry.timestamp);
		if (assistantMs !== undefined) lastAssistantMs = assistantMs;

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

	finalizeSpend();
	return { items, turns };
}

/** 过程统计：只报非零次数，均为零时返回空串；视图去掉旧前缀并放入分区线右组。 */
function historyTraceLine(toolCalls: number, thoughtRuns: number): string {
	const parts: string[] = [];
	if (toolCalls > 0) parts.push(`${toolCalls} 次工具调用`);
	if (thoughtRuns > 0) parts.push(`${thoughtRuns} 段思考`);
	return parts.length > 0 ? `⋯ ${parts.join(" · ")}` : "";
}

/** 紧凑耗时：`12.3s` / `3m12s` / `1h02m`（分隔线上不能像 `1 m 2 s` 那么占地方）。 */
export function formatSpanShort(ms: number | undefined): string | undefined {
	if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined;
	const seconds = ms / 1000;
	const rounded = Math.round(seconds * 10) / 10;
	if (rounded < 60) return `${rounded.toFixed(1)}s`;
	const total = Math.round(seconds);
	if (total < 3600) {
		const minutes = Math.floor(total / 60);
		const rest = total % 60;
		return `${minutes}m${String(rest).padStart(2, "0")}s`;
	}
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	return `${hours}h${String(minutes).padStart(2, "0")}m`;
}

/** 一轮的 token 摘要：`↑1.2k ↓350 tok`（数字为 0/未知的部分省略；全无则空串）。 */
export function turnTokenText(inputTokens: number | undefined, outputTokens: number | undefined): string {
	const parts: string[] = [];
	if (inputTokens !== undefined && inputTokens > 0) parts.push(`↑${formatTokens(inputTokens)}`);
	if (outputTokens !== undefined && outputTokens > 0) parts.push(`↓${formatTokens(outputTokens)}`);
	return parts.length > 0 ? `${parts.join(" ")} tok` : "";
}

const pad2 = (value: number): string => String(value).padStart(2, "0");

/**
 * 轮次时间戳：`今天 14:05` / `昨天 14:05` / `11月19日 14:05` / `2025年11月19日 14:05`。
 *
 * `bare=true` 时给窄终端用的短格式：当天 `14:05`，其它 `1-2 14:05`（跨年带年份）。
 */
function formatTurnStamp(at: string | undefined, now: number, bare = false): string {
	if (!at) return "";
	const date = new Date(at);
	if (Number.isNaN(date.getTime())) return "";
	const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
	const today = new Date(now);
	const startOfDay = (value: Date): number => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
	const dayDiff = Math.round((startOfDay(today) - startOfDay(date)) / 86_400_000);
	const sameYear = date.getFullYear() === today.getFullYear();
	if (bare) {
		if (dayDiff === 0) return clock;
		return sameYear
			? `${date.getMonth() + 1}-${date.getDate()} ${clock}`
			: `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${clock}`;
	}
	const day =
		dayDiff === 0 ? "今天" : dayDiff === 1 ? "昨天" : sameYear
			? `${date.getMonth() + 1}月${date.getDate()}日`
			: `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
	return `${day} ${clock}`;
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

/** 历史问答视图的阅读内宽：随终端收缩，上限 110。 */
export function historyInnerWidth(terminalCols: number): number {
	return overlayInnerWidthForTerminal(terminalCols, HISTORY_MAX_INNER);
}

/**
 * 条目 → 内容行（不含浮层边框）。
 *
 * 样式照搬主视图的两套消息样式（颜色/加粗/图标同源）：
 *   问题 = `U+E370` 图标 + 黄色加粗（代码块/表格不加粗，走 `transformUserMarkdown`）；
 *   回复 = `U+E22C` 主色图标 + 悬挂缩进到第 2 列（正文不加粗）。
 * 每轮开头是一条胭脂红分区线（见 `renderHistoryItems` 的注）。
 *
 * Markdown 实例只活在一次渲染里，行字符串留下来给浮层滚动切片（关闭即释放）。
 */
export function renderHistoryItems(
	items: readonly HistoryItem[],
	options: HistoryRenderOptions,
): HistoryRenderResult {
	const width = Math.max(20, Math.floor(options.width));
	const theme = options.theme;
	const markdownTheme = { ...markdownThemeFor(theme), ...options.links };
	const muted = (text: string) => fgToken(theme, "muted", text);
	// 整条分区线只用**一个**颜色：胭脂红（深色背景亮一档、浅色背景深一档）。
	// 不走主题 token 是有意为之——主题的 accent/borderAccent/muted 拼起来会变成
	// 紫、灰、淡黄三段；这里要的是固定"胭脂红"一个色相。
	const carmine = sgr(
		themePaletteAppearance(theme) === "light"
			? CARMINE_ON_LIGHT_RGB
			: CARMINE_ON_DARK_RGB,
	);
	const lineColor = (text: string) => `${carmine}${text}${RESET_FG}`;
	const now = options.now ?? Date.now();
	/** 消息正文的可用宽度：两边都留出图标/悬挂缩进那一列。 */
	const bodyWidth = Math.max(1, width - GUTTER);

	/**
	 * 分区线：左组（轮次 + 时间）+ 右组（耗时 + token + 工具）之间用**粗线**
	 * （`━`，终端里唯一的"加粗"手段）填充；**整条线只用胭脂红一个颜色**
	 * （`CARMINE_ON_DARK_RGB` / `CARMINE_ON_LIGHT_RGB`，深浅主题两档），靠粗线与留白显眼，不要混别的色。
	 *
	 * 退化顺序：右组从右往左丢（工具次数 → token → 耗时），再缩左组
	 * （去掉"共 N 轮" → 缩成 `3/12` → 时间只留时刻）；时间尽量保留。
	 */
	const divider = (leftVariants: readonly string[], rightVariants: readonly string[], glyph: string): string => {
		const rule = (count: number): string => lineColor(glyph.repeat(count));
		for (const left of leftVariants) {
			for (const right of rightVariants) {
				const headPlain = `${glyph.repeat(3)} ${left} `;
				const rightPlain = right ? ` ${right} ` : "";
				const fill = width - visibleWidth(headPlain) - visibleWidth(rightPlain) - 4;
				if (fill < 2) continue;
				return `${rule(3)} ${lineColor(left)} ${rule(fill)}${right ? ` ${lineColor(right)} ` : ""}${rule(4)}`;
			}
		}
		// 极窄终端兜底：只留最短的左组，线填满剩余。
		const shortest = leftVariants[leftVariants.length - 1] ?? "";
		const headPlain = `${glyph.repeat(2)} ${shortest} `;
		const fill = Math.max(0, width - visibleWidth(headPlain) - 2);
		return `${rule(2)} ${lineColor(shortest)} ${rule(fill)}${rule(2)}`;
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
			lines.push(divider([`⛁ 压缩摘要${detail}`], [""], "┄"));
			// 压缩摘要不是消息，仍按整宽排（不加图标）。
			const summary = new Markdown(item.summary, 0, 0, markdownTheme).render(width);
			const summaryLines = summary.map((line) => truncateToWidth(line, width, ""));
			lines.push(...summaryLines.slice(0, SUMMARY_PREVIEW_LINES));
			const remaining = summaryLines.length - SUMMARY_PREVIEW_LINES;
			if (remaining > 0) lines.push(muted(`⋯ 还有 ${remaining} 行摘要`));
			continue;
		}

		const isTurn = item.kind === "turn";
		if (isTurn) turnStarts.push(lines.length);
		const stampFull = formatTurnStamp(item.at, now);
		const stampBare = formatTurnStamp(item.at, now, true);
		const suffix = (stamp: string): string => (stamp ? ` · ${stamp}` : "");
		// 退化顺序：先丢「共 N 轮」，再缩短时刻；时间留到最后。
		const leftVariants = (item.kind === "turn"
			? [
				`第 ${item.no} 轮 · 共 ${options.turns} 轮${suffix(stampFull)}`,
				`${item.no}/${options.turns}${suffix(stampFull)}`,
				`${item.no}/${options.turns}${suffix(stampBare)}`,
				stampBare,
				`${item.no}/${options.turns}`,
			]
			: [
				`未配对的助手消息${suffix(stampFull)}`,
				`未配对的助手消息${suffix(stampBare)}`,
				"未配对的助手消息",
			]
		).filter((variant, index, all) => variant !== "" && all.indexOf(variant) === index);
		const span = formatSpanShort(item.durationMs) ?? "";
		const tokens = turnTokenText(item.inputTokens, item.outputTokens);
		const tools = historyTraceLine(item.toolCalls, item.thoughtRuns).replace(/^⋯ /u, "");
		const rightVariants = [
			[span, tokens, tools].filter(Boolean).join(" · "),
			[span, tokens].filter(Boolean).join(" · "),
			span,
			"",
		];
		// 轮与轮之间是实线；压缩/未配对助手消息不是一轮，用虚线区分。
		lines.push(divider(leftVariants, rightVariants, isTurn ? "━" : "┄"));
		lines.push("");

		if (item.kind === "turn" && item.question) {
			// `withIcon=false`：这里自己放图标，才能让续行也挂到第 2 列。
			const source = transformUserMarkdown(item.question, false, false);
			// 图标后的空格要一起染色：PUA 字形在 CJK 终端可能按 2 列渲染，
			// 空格留在默认色会露出半截白（与 assistant.ts 的 ASSISTANT_PREFIX 同理）。
			lines.push(...renderBlock(source, userColor(`${ICON_USER_MESSAGE} `), { color: userColor }));
		}
		if (item.segments.length === 0) {
			if (item.kind === "turn") lines.push(`${indent}${muted("（还没有回复）")}`);
			continue;
		}
		// 同一轮的正文段合并成一个块：图标只出现在第一行，其余行统一悬挂缩进。
		const assistantIcon = `${sgr(PALETTE_ACCENT)}${ICON_ASSISTANT_MESSAGE} ${RESET_FG}`;
		lines.push(...renderBlock(item.segments.join("\n\n"), assistantIcon, undefined));
	}

	return { lines, turnStarts };
}
