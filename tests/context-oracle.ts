/** 测试参照实现：旧投影字符口径，与 pi 的 estimateTokens 逐条比对。 */

/** 一张图片折算的字符数（与 pi 的 `ESTIMATED_IMAGE_CHARS` 保持一致）。 */
export const IMAGE_CHARS = 4800;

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

type PartKey = "system" | "tools" | "project" | "skills" | "extensions" | "images" | "user" | "assistant" | "thinking" | "toolCall" | "toolResult" | "other";

type CharsAcc = Record<PartKey, number>;

const SYSTEM_SECTION_PART: Record<string, PartKey> = {
	preamble: "system",
	rules: "system",
	docs: "system",
	cwd: "system",
	addendum: "system",
	tools: "tools",
	project_context: "project",
	skills: "skills",
};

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
		system: 0, tools: 0, project: 0, skills: 0, extensions: 0, images: 0,
		user: 0, assistant: 0, thinking: 0, toolCall: 0, toolResult: 0, other: 0,
	};
}

function addMessageChars(message: ContextMessageLike, acc: CharsAcc): void {
	switch (message.role) {
		case "system": {
			acc.system += typeof message.content === "string" ? message.content.length : 0;
			for (const [name, text] of Object.entries(message.sections ?? {})) {
				if (typeof text !== "string" || text.length === 0) continue;
				const part = SYSTEM_SECTION_PART[name] ?? "extensions";
				acc[part] += text.length;
			}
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
					acc.toolCall += String(typed.name ?? "").length + JSON.stringify(typed.arguments ?? {}).length;
				}
			}
			return;
		}
		case "bashExecution":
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

/** 一条消息的字符数，与 pi 的 `estimateTokens()` 同口径（测试 oracle）。 */
export function messageChars(message: ContextMessageLike): number {
	const acc = emptyAcc();
	addMessageChars(message, acc);
	return Object.values(acc).reduce((sum, value) => sum + value, 0);
}
