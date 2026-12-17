/**
 * 上下文来源色与旧投影估算。
 *
 * `/context` 现在由 `context-snapshot.ts` 从发送前快照计算分类，只复用这里的
 * `CONTEXT_PART_COLORS`；`contextBreakdown()` 保留为旧的投影字符估算（测试与兼容用途），
 * 不再驱动 `/context` 明细。
 *
 * pi 只暴露两样原始数据：
 *   - `ctx.getContextUsage()`：上下文总 token / 窗口 / 百分比；
 *   - `ctx.sessionManager.buildSessionProjection()`：实际进模型的投影消息
 *     （system 消息带 `sections` / `toolsAdded`）。
 * 旧投影估算把投影按「谁占的」拆开：
 *
 *   system 消息 → 系统提示词（preamble / rules / docs / cwd / addendum / 强制整段）
 *                 项目上下文（`project_context` 段，即 AGENTS.md 等）
 *                 技能提示词（`skills` 段）
 *                 工具定义  （`tools` 段 + `toolsAdded` 的 JSON 声明）
 *                 扩展提示词（其余具名 `sections`，由扩展注入）
 *   会话消息   → 用户消息（含扩展注入的 custom）/ 助手回复 / 思考内容 /
 *                 工具调用 / 工具结果 / 图片 / 其它（`!` 命令、分支/压缩摘要；
 *                 `!!` 的 `excludeFromContext` 与 pi 一样不计入）
 *
 * **字符口径逐字复刻 pi 的 `estimateTokens()`**（chars / 4，图片按 4800 字符/张），
 * 所以各部分的字符和 = pi 自己算的总量。再把字符按 `getContextUsage().tokens`
 * 归一化成 token：这样百分比之和 = 100%，且与状态栏那个 `Ctx` 数字对得上。
 * 拿不到总量（刚压缩完、还没等到下一次响应）时退化为"按估算和"，总量显示 `?`。
 *
 * 注意：这是**估算**。pi 的总量优先用 provider 回报的真实 usage（含 cacheRead），
 * 与 chars/4 的口径本来就有偏差，归一化只是把偏差均摊到各部分。
 */

import { CONTEXT_CHART_COLORS } from "./theme.ts";
import type { Rgb } from "./theme.ts";
import type {
	ContextUsageLike,
} from "./pi-shapes.ts";

/** 一张图片折算的字符数（与 pi 的 `ESTIMATED_IMAGE_CHARS` 保持一致）。 */
export const IMAGE_CHARS = 4800;

/** 只依赖投影里用到的字段，方便单测（不 import pi 的重类型）。 */
export interface ContextMessageLike {
	role?: string;
	content?: unknown;
	sections?: Record<string, string | null | undefined>;
	toolsAdded?: Array<{ name?: string }>;
	summary?: string;
	command?: string;
	output?: string;
	/** `!!` 命令（不进上下文）：pi 的 `estimateTokens()` 对它返回 0，这里同口径。 */
	excludeFromContext?: boolean;
}

/** 上下文构成的分类（顺序即面板里的展示顺序）。 */
export type ContextPartKey =
	| "system"
	| "tools"
	| "project"
	| "skills"
	| "extensions"
	| "images"
	| "user"
	| "assistant"
	| "thinking"
	| "toolCall"
	| "toolResult"
	| "other";

export interface ContextPart {
	key: ContextPartKey;
	label: string;
	/** 字符数（未归一化；与 pi 的 estimateTokens 同口径）。 */
	chars: number;
	/** 归一化后的 token 估算。 */
	tokens: number;
	/** 占上下文总量的百分比（0~100）。 */
	percent: number;
}

export interface ContextBreakdown {
	/** pi 上报的上下文 token（未知 = null，例如刚压缩完）。 */
	total: number | null;
	contextWindow: number;
	/** pi 上报的占用百分比（未知 = null）。 */
	percent: number | null;
	/** 归一化的基数（token）：通常是 total，未知时是估算和。 */
	base: number;
	/** 所有部分的字符和（= pi 自己 estimateTokens 的口径）。 */
	chars: number;
	parts: ContextPart[];
}

interface CharsAcc {
	system: number;
	tools: number;
	project: number;
	skills: number;
	extensions: number;
	images: number;
	user: number;
	assistant: number;
	thinking: number;
	toolCall: number;
	toolResult: number;
	other: number;
}

/** 展示顺序 + 中文标签（键必须覆盖 ContextPartKey）。 */
const PART_LABELS: Record<ContextPartKey, string> = {
	system: "系统提示词",
	tools: "工具定义",
	project: "项目上下文",
	skills: "技能提示词",
	extensions: "扩展提示词",
	images: "图片",
	user: "用户消息",
	assistant: "助手回复",
	thinking: "思考内容",
	toolCall: "工具调用",
	toolResult: "工具结果",
	other: "其它",
};

/**
 * 每个分项的分类色（面板里给占比条上色）。
 *
 * 怎么选出来的：固定饱和度 45% / 亮度 66%，色相**每 30° 一档**，这样 12 个颜色
 * 在白/黑底上都够亮、又不刺眼，两两之间也拉得开（测试里钉了"两两 RGB 距离 ≥ 30"
 * 和"不能重复"）。色相按语义分组，读起来有规律：
 *   - 提示词类（系统 / 工具定义 / 项目 / 技能 / 扩展）→ 蓝→青→绿→紫→品红；
 *   - 对话类（用户 / 助手 / 思考）→ 橙 / 蓝 / 黄（思考沿用主题里的黄色）；
 *   - 工具执行（调用 / 结果）→ 青绿 / 绿（同为"工具"一族）；
 *   - 图片 → 粉；其它 → 灰（不抢戏）。
 */
export const CONTEXT_PART_COLORS: Record<ContextPartKey, Rgb> = {
	system: CONTEXT_CHART_COLORS.system,
	tools: CONTEXT_CHART_COLORS.tools,
	project: CONTEXT_CHART_COLORS.project,
	skills: CONTEXT_CHART_COLORS.skills,
	extensions: CONTEXT_CHART_COLORS.extensions,
	images: CONTEXT_CHART_COLORS.images,
	user: CONTEXT_CHART_COLORS.user,
	assistant: CONTEXT_CHART_COLORS.assistant,
	thinking: CONTEXT_CHART_COLORS.thinking,
	toolCall: CONTEXT_CHART_COLORS.toolCall,
	toolResult: CONTEXT_CHART_COLORS.toolResult,
	other: CONTEXT_CHART_COLORS.other,
};

/** system 消息里这几段属于"系统提示词"本身（其余段按下面的映射归类）。 */
const SYSTEM_SECTION_PART: Record<string, ContextPartKey> = {
	preamble: "system",
	rules: "system",
	docs: "system",
	cwd: "system",
	addendum: "system",
	tools: "tools",
	project_context: "project",
	skills: "skills",
};

/** pi 的 chars 口径里，文本块只算 text、图片按固定字符数折算。 */
function contentChars(content: unknown, acc: CharsAcc, part: "user" | "toolResult" | "other"): void {
	if (typeof content === "string") {
		acc[part] += content.length;
		return;
	}
	if (!Array.isArray(content)) return;
	for (const block of content) {
		const typed = block as { type?: string; text?: unknown };
		if (typed?.type === "text" && typeof typed.text === "string") acc[part] += typed.text.length;
		else if (typed?.type === "image") acc.images += IMAGE_CHARS;
	}
}

function emptyAcc(): CharsAcc {
	return {
		system: 0,
		tools: 0,
		project: 0,
		skills: 0,
		extensions: 0,
		images: 0,
		user: 0,
		assistant: 0,
		thinking: 0,
		toolCall: 0,
		toolResult: 0,
		other: 0,
	};
}

/** 把一条投影消息的字符量加进对应的分类里（口径见文件头注释）。 */
function addMessageChars(message: ContextMessageLike, acc: CharsAcc): void {
	switch (message.role) {
		case "system": {
			acc.system += typeof message.content === "string" ? message.content.length : 0;
			for (const [name, text] of Object.entries(message.sections ?? {})) {
				if (typeof text !== "string" || text.length === 0) continue;
				const part = SYSTEM_SECTION_PART[name] ?? "extensions";
				acc[part] += text.length;
			}
			// 工具声明以 JSON 进请求：pi 的 estimateTokens 也算这段。
			if (Array.isArray(message.toolsAdded) && message.toolsAdded.length > 0) {
				acc.tools += JSON.stringify(message.toolsAdded).length;
			}
			return;
		}
		case "user":
			contentChars(message.content, acc, "user");
			return;
		case "toolResult":
			contentChars(message.content, acc, "toolResult");
			return;
		case "custom":
			// 扩展注入的对话消息：归到"用户消息"一侧（不单列一类，省一行）。
			contentChars(message.content, acc, "user");
			return;
		case "assistant": {
			if (!Array.isArray(message.content)) return;
			for (const block of message.content) {
				const typed = block as {
					type?: string;
					text?: unknown;
					thinking?: unknown;
					name?: unknown;
					arguments?: unknown;
				};
				if (typed?.type === "text" && typeof typed.text === "string") {
					acc.assistant += typed.text.length;
				} else if (typed?.type === "thinking" && typeof typed.thinking === "string") {
					acc.thinking += typed.thinking.length;
				} else if (typed?.type === "toolCall") {
					acc.toolCall +=
						String(typed.name ?? "").length + JSON.stringify(typed.arguments ?? {}).length;
				}
			}
			return;
		}
		case "bashExecution":
			// `!!` 的输出不进模型上下文，pi 的 estimateTokens 也是 0：跟着跳过，
			// 否则「其它」虚高、字符和不再等于 pi 的口径（归一化基准会偏）。
			if (message.excludeFromContext === true) return;
			acc.other += (message.command?.length ?? 0) + (message.output?.length ?? 0);
			return;
		case "branchSummary":
		case "compactionSummary":
			acc.other += message.summary?.length ?? 0;
			return;
		default:
			return;
	}
}

/**
 * 一条消息的字符数。**与 pi 的 `estimateTokens()` 同口径**（测试里会逐条比对），
 * 拆分类时用同一个累加器，避免两套口径漂移。
 */
export function messageChars(message: ContextMessageLike): number {
	const acc = emptyAcc();
	addMessageChars(message, acc);
	return Object.values(acc).reduce((sum, value) => sum + value, 0);
}

/**
 * 拆分上下文构成。
 *
 * @param messages `sessionManager.buildSessionProjection().messages`
 * @param usage    `ctx.getContextUsage()`（形状复用 `pi-shapes.ts` 的 `ContextUsageLike`，拿不到就传 undefined）
 */
export function contextBreakdown(
	messages: readonly ContextMessageLike[],
	usage?: ContextUsageLike | undefined,
): ContextBreakdown {
	const acc = emptyAcc();
	for (const message of messages) addMessageChars(message, acc);

	const chars = Object.values(acc).reduce((sum, value) => sum + value, 0);
	const reported = usage?.tokens;
	const known = typeof reported === "number" && Number.isFinite(reported) && reported > 0;
	// 归一化基数：优先用 pi 上报的总量；否则退回 chars/4 的估算。
	const base = known ? (reported as number) : Math.ceil(chars / 4);

	const order: ContextPartKey[] = [
		"system",
		"tools",
		"project",
		"skills",
		"extensions",
		"images",
		"user",
		"assistant",
		"thinking",
		"toolCall",
		"toolResult",
		"other",
	];
	const parts: ContextPart[] = [];
	for (const key of order) {
		const partChars = acc[key];
		// "其它"没有内容时不占一行；其余固定展示（0 也是有意义的信息）。
		if (key === "other" && partChars === 0) continue;
		const tokens = chars > 0 ? Math.round((base * partChars) / chars) : 0;
		parts.push({
			key,
			label: PART_LABELS[key],
			chars: partChars,
			tokens,
			percent: base > 0 ? (tokens / base) * 100 : 0,
		});
	}

	return {
		total: known ? (reported as number) : null,
		contextWindow: usage?.contextWindow ?? 0,
		percent:
			typeof usage?.percent === "number" && Number.isFinite(usage.percent)
				? usage.percent
				: null,
		base,
		chars,
		parts,
	};
}
