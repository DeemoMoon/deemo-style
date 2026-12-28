/** `/context`：发送前快照分类估算，收到厂商实报输入后校准。 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { contextUsageCached } from "./text.ts";
import { openOverlay, OVERLAY_HINT } from "./overlay.ts";
import { buildContextPanelModel, renderContextPanelLines, type ContextCategoryInput, type ContextItemInput } from "./context-panel-view.ts";
import { CONTEXT_CATEGORY_LABELS, CONTEXT_CATEGORY_ORDER } from "./context-contract.ts";
import { ContextCapture } from "./context-capture.ts";
import type { ContextSnapshot, SnapshotOptions } from "./context-snapshot.ts";
import { panelTheme, terminalInnerWidth } from "./panel-chrome.ts";
import { hostSettings, systemPromptOptions } from "./pi-host.ts";
import { isRecord } from "./pi-shapes.ts";

const PANEL_INNER_WIDTH = 90;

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
	const value = systemPromptOptions(ctx);
	const base = isRecord(value) ? value : {};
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

function compactionSettings(pi: ExtensionAPI): { reserveTokens: number | null; enabled?: boolean } {
	const settings = hostSettings(pi);
	const reserve = settings?.compaction?.reserveTokens;
	return { reserveTokens: typeof reserve === "number" && reserve > 0 ? reserve : null, enabled: settings?.compaction?.enabled };
}

function toCategoryInputs(snapshot: ContextSnapshot | undefined): ContextCategoryInput[] {
	if (!snapshot) {
		return CONTEXT_CATEGORY_ORDER.map((key) => ({ key, label: CONTEXT_CATEGORY_LABELS[key], tokens: 0, items: [], unverified: true }));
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
			: "明细（发送前快照粗估，尚未校准；≈ 为粗估）"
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
	// 首次排版按终端实际可用宽度（扣边框与两侧边距），宽屏上限 90；
	// 窄屏由视图自行堆叠/缩窄，不靠超出可用宽度的硬最小值。
	const initialInner = cols > 0 ? Math.min(PANEL_INNER_WIDTH, terminalInnerWidth(cols)) : PANEL_INNER_WIDTH;
	const theme = panelTheme(ctx);
	// 缩放时 openOverlay 会把实际内宽传进来；只重排已算好的 model，不重新请求上下文。
	const rebuild = (width: number) => renderContextPanelLines(model, width, theme);
	// 传给 openOverlay 的内宽用自然上限 90：布局时再按实时终端列数夹取，
	// 避免窄屏打开后放大仍锁在初始窄宽。
	await openOverlay(ctx, { title: "上下文占用", lines: rebuild(initialInner), hint: OVERLAY_HINT, innerWidth: PANEL_INNER_WIDTH, rebuild });
}

/** 捕获发送前可见载荷，并用当前分支回复的实报输入校准。 */
export function setupContextPanel(pi: ExtensionAPI): void {
	const capture = new ContextCapture();
	const reset = () => capture.reset();
	pi.on("session_start", reset);
	pi.on("session_shutdown", reset);
	pi.on("session_compact", reset);
	pi.on("session_tree", reset);
	pi.on("agent_start", reset);
	pi.on("before_provider_request", (event, ctx) => {
		capture.beginRequest({
			sessionId: ctx.sessionManager.getSessionId(),
			payload: event.payload,
			options: snapshotOptions(ctx),
			model: ctx.model,
		});
	});
	pi.on("provider_stream_event", (event, ctx) => {
		capture.observeStreamUsage(event, ctx.model);
	});
	pi.on("message_end", (event, ctx) => {
		capture.completeMessage({
			sessionId: ctx.sessionManager.getSessionId(),
			message: event.message,
			currentModel: ctx.model,
		});
	});
	pi.registerCommand("context", {
		description: "上下文占用面板",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return;
			const view = capture.view(ctx.sessionManager.getSessionId());
			await showContextPanel(pi, ctx, view.snapshot, view.reportedInput);
		},
	});
}
