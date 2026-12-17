/** `/context`：窗口用量来自 Pi，分类只消费可以核实的请求证据。 */
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { contextUsageCached } from "./text.ts";
import { openOverlay, OVERLAY_HINT } from "./overlay.ts";
import { buildContextPanelModel, renderContextPanelLines, type ContextCategoryInput, type ContextItemInput } from "./context-panel-view.ts";
import { isRecord } from "./pi-shapes.ts";

const PANEL_INNER_WIDTH = 90;
const PANEL_MIN_INNER = 60;
const fallbackTheme = { fg: (_token: string, text: string): string => text } as unknown as Theme;

const CATEGORIES = [
	["system", "提示词"], ["tools", "工具"], ["skills", "技能"], ["files", "文件"],
	["messages", "对话消息"], ["toolResults", "工具结果"], ["other", "其他"],
] as const satisfies readonly (readonly [ContextCategoryInput["key"], string])[];

interface ToolEcho {
	sessionId: string;
	responseId: string;
	model: string;
	items: ContextItemInput[];
}

/** OpenAI Responses 回显的是模型可调用的顶层工具；不证明系统文本或其他输入项。 */
function toolEcho(event: unknown, ctx: ExtensionContext): ToolEcho | undefined {
	if (!isRecord(event) || event.provider !== "openai" || event.api !== "openai-responses" || typeof event.model !== "string") return;
	const data = event.data;
	if (!isRecord(data) || data.type !== "response.completed" || !isRecord(data.response)) return;
	const response = data.response;
	if (response.status !== "completed" || typeof response.id !== "string" || !response.id || !Array.isArray(response.tools)) return;
	const items = new Map<string, number>();
	for (const tool of response.tools) {
		if (!isRecord(tool) || tool.type !== "function" || typeof tool.name !== "string" || !tool.name) continue;
		const description = typeof tool.description === "string" ? tool.description : "";
		const parameters = isRecord(tool.parameters) ? JSON.stringify(tool.parameters) : "";
		const chars = tool.name.length + description.length + parameters.length;
		items.set(tool.name, (items.get(tool.name) ?? 0) + chars);
	}
	return { sessionId: ctx.sessionManager.getSessionId(), responseId: response.id, model: event.model,
		items: [...items].map(([label, chars]) => ({ label, chars })) };
}

function matchesReply(echo: ToolEcho, message: unknown): boolean {
	return isRecord(message) && message.role === "assistant" && message.provider === "openai"
		&& message.api === "openai-responses" && message.responseId === echo.responseId && message.model === echo.model
		&& (message.stopReason === "stop" || message.stopReason === "toolUse");
}

function compactionSettings(pi: ExtensionAPI): { reserveTokens: number | null; enabled?: boolean } {
	try {
		const fn = (pi as unknown as { getSettings?: () => unknown }).getSettings;
		const settings = fn?.call(pi) as { compaction?: { reserveTokens?: number; enabled?: boolean } } | undefined;
		const reserve = settings?.compaction?.reserveTokens;
		return { reserveTokens: typeof reserve === "number" && reserve > 0 ? reserve : null, enabled: settings?.compaction?.enabled };
	} catch {
		return { reserveTokens: null };
	}
}

async function showContextPanel(pi: ExtensionAPI, ctx: ExtensionContext, tools: readonly ContextItemInput[] | undefined): Promise<void> {
	if (ctx.mode !== "tui") return;
	const usage = contextUsageCached(ctx);
	const compaction = compactionSettings(pi);
	const categories = CATEGORIES.map(([key, label]): ContextCategoryInput => {
		const hasEvidence = key === "tools" && tools !== undefined;
		const items = hasEvidence ? tools : [];
		return { key, label, items, chars: items.reduce((sum, item) => sum + item.chars, 0), unverified: !hasEvidence };
	});
	const model = buildContextPanelModel({
		categories,
		windowTokens: usage?.contextWindow ?? ctx.model?.contextWindow ?? 0,
		usedTokens: typeof usage?.tokens === "number" && Number.isFinite(usage.tokens) && usage.tokens >= 0 ? usage.tokens : null,
		reserveTokens: compaction.reserveTokens, compactionEnabled: compaction.enabled,
	});
	const cols = process.stdout.columns ?? 0;
	const inner = cols > 0 ? Math.max(PANEL_MIN_INNER, Math.min(PANEL_INNER_WIDTH, cols - 8)) : PANEL_INNER_WIDTH;
	const theme = (ctx.ui as { theme?: Theme }).theme ?? fallbackTheme;
	const rebuild = (width: number) => renderContextPanelLines(model, width, theme);
	await openOverlay(ctx, { title: "上下文占用", lines: rebuild(inner), hint: OVERLAY_HINT, innerWidth: inner, rebuild });
}

/** 只保留回显的名称与字符数；响应 ID 必须与当前会话真正的助手回复匹配。 */
export function setupContextPanel(pi: ExtensionAPI): void {
	const pending = new Map<string, ToolEcho>();
	let verified: ToolEcho | undefined;
	const reset = () => { pending.clear(); verified = undefined; };
	pi.on("session_start", reset);
	pi.on("session_shutdown", reset);
	pi.on("session_compact", reset);
	pi.on("session_tree", reset);
	pi.on("agent_start", reset);
	pi.on("provider_stream_event", (event, ctx) => {
		const echo = toolEcho(event, ctx);
		if (!echo) return;
		if (pending.size >= 8) {
			const oldest = pending.keys().next().value;
			if (oldest !== undefined) pending.delete(oldest);
		}
		pending.set(echo.responseId, echo);
	});
	pi.on("message_end", (event, ctx) => {
		const message = event.message;
		if (message.role !== "assistant") return;
		const echo = message.responseId ? pending.get(message.responseId) : undefined;
		pending.clear();
		verified = echo && echo.sessionId === ctx.sessionManager.getSessionId() && matchesReply(echo, message) ? echo : undefined;
	});
	pi.registerCommand("context", {
		description: "上下文占用面板",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return;
			let items: readonly ContextItemInput[] | undefined;
			if (verified?.sessionId === ctx.sessionManager.getSessionId()) {
				const messages = ctx.sessionManager.buildSessionProjection?.().messages ?? [];
				const reply = messages.findLast((message) => message.role === "assistant");
				if (matchesReply(verified, reply)) items = verified.items;
			}
			await showContextPanel(pi, ctx, items);
		},
	});
}
