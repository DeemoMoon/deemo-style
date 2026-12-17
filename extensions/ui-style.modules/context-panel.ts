/** `/context`：发送前快照分类估算，收到厂商实报输入后校准。 */
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { contextUsageCached } from "./text.ts";
import { openOverlay, OVERLAY_HINT } from "./overlay.ts";
import { buildContextPanelModel, renderContextPanelLines, type ContextCategoryInput, type ContextItemInput } from "./context-panel-view.ts";
import { calibrateSnapshot, parseRequestSnapshot, type ContextSnapshot, type SnapshotOptions } from "./context-snapshot.ts";
import { isRecord } from "./pi-shapes.ts";

const PANEL_INNER_WIDTH = 90;
const PANEL_MIN_INNER = 60;
const fallbackTheme = { fg: (_token: string, text: string): string => text } as unknown as Theme;

const CATEGORIES = [
	["system", "提示词"], ["tools", "工具"], ["skills", "技能"], ["files", "文件"],
	["messages", "对话消息"], ["toolResults", "工具结果"], ["other", "其他"],
] as const satisfies readonly (readonly [ContextCategoryInput["key"], string])[];

interface StoredSnapshot {
	sessionId: string;
	snapshot: ContextSnapshot;
	provider?: string;
	api?: string;
	model?: string;
}

interface StoredReport {
	sessionId: string;
	input?: number;
}

function stringMap(value: unknown): Record<string, string> | undefined {
	if (!isRecord(value)) return undefined;
	const entries = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string");
	return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function guidelinesMap(value: unknown): Record<string, readonly string[]> | undefined {
	if (!isRecord(value)) return undefined;
	const result: Record<string, readonly string[]> = {};
	for (const [name, list] of Object.entries(value)) {
		if (!Array.isArray(list)) continue;
		const strings = list.filter((item): item is string => typeof item === "string");
		if (strings.length > 0) result[name] = strings;
	}
	return Object.keys(result).length > 0 ? result : undefined;
}

function snapshotOptions(ctx: ExtensionContext): SnapshotOptions {
	const getOptions = (ctx as unknown as { getSystemPromptOptions?: () => unknown }).getSystemPromptOptions;
	let base: Record<string, unknown> = {};
	try {
		const value = typeof getOptions === "function" ? getOptions.call(ctx) : undefined;
		if (isRecord(value)) base = value;
	} catch {
		base = {};
	}
	const sections = isRecord(base.sections) ? Object.keys(base.sections) : [];
	return {
		api: ctx.model?.api,
		model: ctx.model?.id,
		cwd: ctx.cwd,
		toolSnippets: stringMap(base.toolSnippets),
		toolGuidelines: guidelinesMap(base.toolGuidelines),
		extensionSections: sections,
	};
}

function usageInputTokens(usage: unknown): number | undefined {
	if (!isRecord(usage)) return undefined;
	const input = usage.input;
	const cacheRead = usage.cacheRead;
	const cacheWrite = usage.cacheWrite;
	if (typeof input !== "number" || !Number.isFinite(input) || input < 0) return undefined;
	const read = typeof cacheRead === "number" && Number.isFinite(cacheRead) && cacheRead >= 0 ? cacheRead : 0;
	const write = typeof cacheWrite === "number" && Number.isFinite(cacheWrite) && cacheWrite >= 0 ? cacheWrite : 0;
	const total = input + read + write;
	return Number.isSafeInteger(total) ? total : undefined;
}

/** 从服务商流事件读取原始输入 token 与响应 ID；不同协议字段不同。 */
function rawInputUsage(event: unknown): { input: number; responseId?: string } | undefined {
	if (!isRecord(event)) return undefined;
	const data = event.data;
	if (!isRecord(data)) return undefined;
	if (data.type === "response.completed" && isRecord(data.response) && isRecord(data.response.usage)) {
		const input = data.response.usage.input_tokens;
		if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 0) return undefined;
		return { input, responseId: typeof data.response.id === "string" ? data.response.id : undefined };
	}
	if (isRecord(data.usage)) {
		const input = data.usage.prompt_tokens;
		if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 0) return undefined;
		return { input, responseId: typeof data.id === "string" ? data.id : undefined };
	}
	return undefined;
}

function matchesModel(expected: StoredSnapshot, event: unknown): boolean {
	if (!isRecord(event)) return false;
	if (expected.provider !== undefined && typeof event.provider === "string" && event.provider !== expected.provider) return false;
	if (expected.api !== undefined && typeof event.api === "string" && event.api !== expected.api) return false;
	if (expected.model !== undefined && typeof event.model === "string" && event.model !== expected.model) return false;
	return true;
}

function messageMatchesModel(expected: StoredSnapshot, message: unknown): boolean {
	if (!isRecord(message)) return false;
	if (expected.provider !== undefined && typeof message.provider === "string" && message.provider !== expected.provider) return false;
	if (expected.api !== undefined && typeof message.api === "string" && message.api !== expected.api) return false;
	if (expected.model !== undefined && typeof message.model === "string" && message.model !== expected.model) return false;
	return true;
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

function toCategoryInputs(snapshot: ContextSnapshot | undefined): ContextCategoryInput[] {
	if (!snapshot) {
		return CATEGORIES.map(([key, label]) => ({ key, label, tokens: 0, items: [], unverified: true }));
	}
	return snapshot.categories.map((category): ContextCategoryInput => ({
		key: category.key,
		label: category.label,
		tokens: category.tokens,
		items: category.items.map((item): ContextItemInput => ({ label: item.label, tokens: item.tokens, unknown: item.unknown })),
		unverified: false,
		unknown: category.unknown,
	}));
}

async function showContextPanel(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	snapshot: ContextSnapshot | undefined,
	reportedInput: number | undefined,
): Promise<void> {
	if (ctx.mode !== "tui") return;
	const usage = contextUsageCached(ctx);
	const compaction = compactionSettings(pi);
	const detailNote = snapshot
		? snapshot.calibrated
			? "明细（发送前快照估算，按实报输入校准；≈ 为估算）"
			: "明细（发送前快照估算，尚未校准；≈ 为估算）"
		: "明细（未核实：尚无发送前快照或请求不可解析）";
	const model = buildContextPanelModel({
		categories: toCategoryInputs(snapshot),
		windowTokens: usage?.contextWindow ?? ctx.model?.contextWindow ?? 0,
		usedTokens: typeof usage?.tokens === "number" && Number.isFinite(usage.tokens) && usage.tokens >= 0 ? usage.tokens : null,
		reportedInputTokens: reportedInput,
		reserveTokens: compaction.reserveTokens,
		compactionEnabled: compaction.enabled,
		detailNote,
		calibrated: snapshot?.calibrated,
	});
	const cols = process.stdout.columns ?? 0;
	const inner = cols > 0 ? Math.max(PANEL_MIN_INNER, Math.min(PANEL_INNER_WIDTH, cols - 8)) : PANEL_INNER_WIDTH;
	const theme = (ctx.ui as { theme?: Theme }).theme ?? fallbackTheme;
	const rebuild = (width: number) => renderContextPanelLines(model, width, theme);
	await openOverlay(ctx, { title: "上下文占用", lines: rebuild(inner), hint: OVERLAY_HINT, innerWidth: inner, rebuild });
}

/** 捕获发送前可见载荷，并用当前分支回复的实报输入校准。 */
export function setupContextPanel(pi: ExtensionAPI): void {
	let pending: StoredSnapshot | undefined;
	let current: StoredSnapshot | undefined;
	let reported: StoredReport | undefined;
	let pendingRawInput: number | undefined;
	let pendingRawResponseId: string | undefined;
	const reset = () => {
		pending = undefined;
		current = undefined;
		reported = undefined;
		pendingRawInput = undefined;
		pendingRawResponseId = undefined;
	};
	pi.on("session_start", reset);
	pi.on("session_shutdown", reset);
	pi.on("session_compact", reset);
	pi.on("session_tree", reset);
	pi.on("agent_start", reset);
	pi.on("before_provider_request", (event, ctx) => {
		const snapshot = parseRequestSnapshot(event.payload, snapshotOptions(ctx));
		pending = snapshot ? {
			sessionId: ctx.sessionManager.getSessionId(),
			snapshot,
			provider: ctx.model?.provider,
			api: ctx.model?.api,
			model: ctx.model?.id,
		} : undefined;
		current = undefined;
		reported = undefined;
		pendingRawInput = undefined;
		pendingRawResponseId = undefined;
	});
	pi.on("provider_stream_event", (event, ctx) => {
		const usage = rawInputUsage(event);
		if (!usage) return;
		if (pending && !matchesModel(pending, event)) return;
		if (!pending && ctx.model) {
			if (typeof event.provider === "string" && typeof ctx.model.provider === "string" && event.provider !== ctx.model.provider) return;
			if (typeof event.api === "string" && typeof ctx.model.api === "string" && event.api !== ctx.model.api) return;
			if (typeof event.model === "string" && typeof ctx.model.id === "string" && event.model !== ctx.model.id) return;
		}
		pendingRawInput = usage.input;
		pendingRawResponseId = usage.responseId;
	});
	pi.on("message_end", (event, ctx) => {
		const message = event.message;
		if (message.role !== "assistant") return;
		const sessionId = ctx.sessionManager.getSessionId();
		const failed = message.stopReason === "error" || message.stopReason === "aborted";
		if (failed) {
			reset();
			return;
		}
		const pendingMatches = Boolean(pending && pending.sessionId === sessionId && messageMatchesModel(pending, message));
		const rawMatches = pending
			? pendingMatches && (!pendingRawResponseId || !message.responseId || pendingRawResponseId === message.responseId)
			: true;
		const reportedInput = (rawMatches ? pendingRawInput : undefined) ?? usageInputTokens(message.usage);
		reported = { sessionId, input: reportedInput };
		if (pendingMatches && pending && !pending.snapshot.partial) {
			current = { sessionId, snapshot: calibrateSnapshot(pending.snapshot, reportedInput) };
		} else {
			current = undefined;
		}
		pending = undefined;
		pendingRawInput = undefined;
		pendingRawResponseId = undefined;
	});
	pi.registerCommand("context", {
		description: "上下文占用面板",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return;
			const sessionId = ctx.sessionManager.getSessionId();
			const active = pending?.sessionId === sessionId ? pending : current?.sessionId === sessionId ? current : undefined;
			const snapshot = active?.snapshot.partial ? undefined : active?.snapshot;
			const report = reported?.sessionId === sessionId ? reported.input : undefined;
			await showContextPanel(pi, ctx, snapshot, report);
		},
	});
}
