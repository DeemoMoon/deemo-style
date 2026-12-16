/**
 * 上下文占用面板（`/context` 命令）：取一次快照 → 组装 7 类模型 → 只读浮层（默认内宽 90，最低 60）。
 *
 * 数据源：会话投影消息 + 上下文用量（与状态栏同口径的缓存）、系统提示选项
 * （每段/每个上下文文件/每个技能）、工具全量清单（区分内置/扩展/MCP）、
 * 压缩设置（预留 token）。任何一项拿不到都按降级规则处理，不编造。
 */

import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { contextBreakdown, type ContextMessageLike, type ContextPartKey } from "./context-breakdown.ts";
import { contextUsageCached } from "./text.ts";
import { openOverlay, OVERLAY_HINT } from "./overlay.ts";
import { buildContextPanelModel, renderContextPanelLines, type ContextCategoryInput } from "./context-panel-view.ts";
import { isMcpTool, toolDeclChars as declChars, type ContextUsageLike, type ToolLike } from "./pi-shapes.ts";

// 面板默认内宽 90（三列明细更舒展）；终端不够宽时按列数收缩。
const PANEL_INNER_WIDTH = 90;
const PANEL_MIN_INNER = 60;
const fallbackTheme = { fg: (_token: string, text: string): string => text } as unknown as Theme;

const SECTION_LABELS: Record<string, string> = {
	preamble: "基础说明",
	rules: "规则",
	docs: "文档索引",
	cwd: "目录段",
	addendum: "补充说明",
	model: "模型段",
};

function projectionMessages(ctx: ExtensionContext): ContextMessageLike[] {
	try {
		const value = ctx.sessionManager.buildSessionProjection?.();
		return (value?.messages ?? []) as ContextMessageLike[];
	} catch {
		return [];
	}
}

function systemPromptOptions(ctx: ExtensionContext): {
	sections: Record<string, string>;
	contextFiles: { path: string; content: string }[];
	skills: { name: string; description?: string }[];
	appendSystemPrompt: string;
} | undefined {
	try {
		const fn = (ctx as unknown as { getSystemPromptOptions?: () => unknown }).getSystemPromptOptions;
		if (typeof fn !== "function") return undefined;
		const value = fn.call(ctx) as {
			sections?: Record<string, string>;
			contextFiles?: { path: string; content: string }[];
			skills?: { name: string; description?: string }[];
			appendSystemPrompt?: string;
		};
		return {
			sections: value.sections ?? {},
			contextFiles: value.contextFiles ?? [],
			skills: value.skills ?? [],
			appendSystemPrompt: value.appendSystemPrompt ?? "",
		};
	} catch {
		return undefined;
	}
}

function allTools(pi: ExtensionAPI): ToolLike[] {
	try {
		const fn = (pi as unknown as { getAllTools?: () => unknown }).getAllTools;
		if (typeof fn !== "function") return [];
		const value = fn.call(pi);
		return Array.isArray(value) ? (value as ToolLike[]) : [];
	} catch {
		return [];
	}
}


function compactionSettings(pi: ExtensionAPI): { reserveTokens: number | null; enabled?: boolean } {
	try {
		const fn = (pi as unknown as { getSettings?: () => unknown }).getSettings;
		if (typeof fn !== "function") return { reserveTokens: null };
		const settings = fn.call(pi) as { compaction?: { reserveTokens?: number; enabled?: boolean } };
		const reserve = settings?.compaction?.reserveTokens;
		return {
			reserveTokens: typeof reserve === "number" && reserve > 0 ? reserve : null,
			enabled: settings?.compaction?.enabled,
		};
	} catch {
		return { reserveTokens: null };
	}
}

const partChars = (parts: Map<string, number>, key: ContextPartKey): number => parts.get(key) ?? 0;

/** 组装 7 类输入。 */
function collectContextCategories(input: {
	breakdownParts: readonly { key: ContextPartKey; chars: number }[];
	options: ReturnType<typeof systemPromptOptions>;
	tools: readonly ToolLike[];
}): ContextCategoryInput[] {
	const parts = new Map(input.breakdownParts.map((part) => [part.key as string, part.chars]));
	const options = input.options;
	const mcpTools = input.tools.filter(isMcpTool);
	const otherTools = input.tools.filter((tool) => !isMcpTool(tool));
	const mcpChars = mcpTools.reduce((acc, tool) => acc + declChars(tool), 0);

	const categories: ContextCategoryInput[] = [];
	const add = (key: ContextCategoryInput["key"], label: string, chars: number, items: ContextCategoryInput["items"]) => {
		categories.push({ key, label, chars, items });
	};

	// 系统提示词：已知段落单独成项；未知段落归「其他」（扩展注入）。
	const systemChars = partChars(parts, "system");
	const systemItems: { label: string; chars: number }[] = [];
	const extensionSectionItems: { label: string; chars: number }[] = [];
	if (options) {
		for (const [name, text] of Object.entries(options.sections)) {
			if (typeof text !== "string" || text.length === 0) continue;
			if (name in SECTION_LABELS) systemItems.push({ label: SECTION_LABELS[name]!, chars: text.length });
			else if (name === "tools" || name === "project_context" || name === "skills") continue;
			else extensionSectionItems.push({ label: name, chars: text.length });
		}
		if (options.appendSystemPrompt) systemItems.push({ label: "追加提示", chars: options.appendSystemPrompt.length });
		const covered = systemItems.reduce((acc, item) => acc + item.chars, 0);
		if (covered < systemChars) systemItems.push({ label: "其它系统提示", chars: systemChars - covered });
	} else if (systemChars > 0) {
		systemItems.push({ label: "整段（无法细分）", chars: systemChars });
	}
	add("system", "系统提示词", systemChars, systemItems);

	// 项目上下文：按文件；拿不到选项时整段。
	const projectChars = partChars(parts, "project");
	const projectItems: { label: string; chars: number }[] = [];
	if (options) {
		for (const file of options.contextFiles) {
			if (typeof file.content !== "string") continue;
			projectItems.push({ label: file.path.split(/[\\/]/).pop() ?? file.path, chars: file.content.length });
		}
		const covered = projectItems.reduce((acc, item) => acc + item.chars, 0);
		if (covered < projectChars) projectItems.push({ label: "其它上下文文件", chars: projectChars - covered });
	} else if (projectChars > 0) {
		projectItems.push({ label: "整段（无法细分）", chars: projectChars });
	}
	add("project", "项目上下文", projectChars, projectItems);

	// 工具定义：非 MCP 工具声明；差额归「工具规则/包装」。
	const declaredToolsChars = Math.max(0, partChars(parts, "tools") - mcpChars);
	const toolItems = otherTools.map((tool) => ({ label: tool.name ?? "?", chars: declChars(tool) }));
	const toolCovered = toolItems.reduce((acc, item) => acc + item.chars, 0);
	if (toolItems.length === 0) toolItems.push({ label: "整段（无法细分）", chars: declaredToolsChars });
	else if (toolCovered < declaredToolsChars) toolItems.push({ label: "工具规则/包装", chars: declaredToolsChars - toolCovered });
	// 类合计取「明细之和」：getAllTools 的声明可能比 projection 多（hidden tools 等），
	// 取较宽的一边才能保证「类合计 = 明细和」（工单 05）。
	const toolsChars = toolItems.reduce((acc, item) => acc + item.chars, 0);
	add("tools", "工具定义", toolsChars, toolItems);

	// MCP 工具：按工具（名称）。
	add("mcp", "MCP 工具", mcpChars, mcpTools.map((tool) => ({ label: tool.name ?? "?", chars: declChars(tool) })));

	// 技能提示词：按技能（description 长度）。
	const skillsChars = partChars(parts, "skills");
	const skillItems: { label: string; chars: number }[] = [];
	if (options) {
		for (const skill of options.skills) {
			const chars = (skill.description ?? "").length;
			if (chars > 0) skillItems.push({ label: skill.name, chars });
		}
		const covered = skillItems.reduce((acc, item) => acc + item.chars, 0);
		if (covered < skillsChars) skillItems.push({ label: "技能包装/其它", chars: skillsChars - covered });
	} else if (skillsChars > 0) {
		skillItems.push({ label: "整段（无法细分）", chars: skillsChars });
	}
	add("skills", "技能提示词", skillsChars, skillItems);

	// 对话消息：按消息类型。
	const messageParts: ContextPartKey[] = ["user", "assistant", "thinking", "toolCall", "toolResult", "images"];
	const messageLabels: Record<string, string> = {
		user: "用户消息",
		assistant: "助手回复",
		thinking: "思考内容",
		toolCall: "工具调用",
		toolResult: "工具结果",
		images: "图片",
	};
	const messagesChars = messageParts.reduce((acc, key) => acc + partChars(parts, key), 0);
	add(
		"messages",
		"对话消息",
		messagesChars,
		messageParts
			.filter((key) => partChars(parts, key) > 0)
			.map((key) => ({ label: messageLabels[key] ?? key, chars: partChars(parts, key) })),
	);

	// 其他：扩展注入的段落 + 压缩/分支摘要。
	const otherChars = partChars(parts, "extensions") + partChars(parts, "other");
	const otherItems: { label: string; chars: number }[] = [];
	for (const item of extensionSectionItems) otherItems.push({ label: `扩展 · ${item.label}`, chars: item.chars });
	if (partChars(parts, "other") > 0) otherItems.push({ label: "压缩/分支摘要", chars: partChars(parts, "other") });
	const otherCovered = otherItems.reduce((acc, item) => acc + item.chars, 0);
	if (otherCovered < otherChars) otherItems.push({ label: "其它", chars: otherChars - otherCovered });
	add("other", "其他", otherChars, otherItems);

	return categories;
}

/** 打开上下文占用面板（`/context` 命令）。 */
export async function showContextPanel(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
	if (ctx.mode !== "tui") return;
	const theme = (ctx.ui as { theme?: Theme }).theme ?? fallbackTheme;
	const usage: ContextUsageLike = contextUsageCached(ctx);
	const messages = projectionMessages(ctx);
	const breakdown = contextBreakdown(messages, usage);
	const options = systemPromptOptions(ctx);
	const tools = allTools(pi);
	const compaction = compactionSettings(pi);

	const categories = collectContextCategories({
		breakdownParts: breakdown.parts.map((part) => ({ key: part.key, chars: part.chars })),
		options,
		tools,
	});
	const model = buildContextPanelModel({
		categories,
		windowTokens: usage?.contextWindow ?? ctx.model?.contextWindow ?? 0,
		usedTokens: breakdown.total,
		reserveTokens: compaction.reserveTokens,
		compactionEnabled: compaction.enabled,
	});
	const terminalCols = process.stdout.columns ?? 0;
	const inner = terminalCols > 0
		? Math.max(PANEL_MIN_INNER, Math.min(PANEL_INNER_WIDTH, terminalCols - 8))
		: PANEL_INNER_WIDTH;
	const lines = renderContextPanelLines(model, inner, theme);
	await openOverlay(ctx, {
		title: "上下文占用",
		lines,
		hint: OVERLAY_HINT,
		innerWidth: inner,
	});
}

/** 注册 `/context` 命令（命令上下文才有精确的系统提示选项；快捷键拿不到，故不做快捷键）。 */
export function setupContextPanel(pi: ExtensionAPI): void {
	pi.registerCommand("context", {
		description: "上下文占用面板（精确细分）",
		handler: async (_args, ctx) => {
			await showContextPanel(pi, ctx);
		},
	});
}
