/** web-access 搜索展示契约的适配器；共享状态层负责状态行、标题摘要和结果入口。 */
import { createStatusPresentation, type StatusDiagnostic, type StatusItem } from "./status-display.ts";
import { isRecord } from "./pi-shapes.ts";
import { formatPanelDuration } from "./text.ts";
import { markdownText, oneLine } from "./text-preview.ts";
import { ICON_CLOCK, ICON_WEB } from "./theme.ts";

const ENGINE_LABEL = {
	pending: "等待中",
	running: "运行中",
	completed: "完成",
	failed: "失败",
	skipped: "已跳过",
	cancelled: "已取消",
} as const;

type SearchEngineStatus = keyof typeof ENGINE_LABEL;
type SearchEngine = {
	id: string; label: string; status: SearchEngineStatus;
	elapsedMs?: number; resultCount?: number; reason?: string;
};
type SearchHit = {
	title: string; url: string; snippet?: string; publishedAt?: string;
	publishedAtSource?: "structured" | "estimated"; engines: string[];
};
interface SearchDetails {
	status: "running" | "completed" | "failed" | "cancelled";
	query: string;
	elapsedMs: number;
	resultCount: number;
	engines: SearchEngine[];
	hits: SearchHit[];
	degraded: string[];
	partialFailures: { engine: string; reason: string }[];
	omitted: number;
	error?: string;
}

function nonnegative(n: unknown): n is number {
	return typeof n === "number" && Number.isFinite(n) && n >= 0;
}
function count(n: unknown): boolean { return nonnegative(n) && Number.isInteger(n); }
type RunningClock = { elapsedMs: number; observedAt: number };

function optional(value: unknown, check: (input: unknown) => boolean): boolean {
	return value === undefined || check(value);
}
function string(value: unknown): value is string { return typeof value === "string"; }
function strings(value: unknown): value is string[] { return Array.isArray(value) && value.every(string); }

/** 不依赖另一个扩展的安装路径；只校验本视图实际消费的 v1 字段。 */
function isSearchDetails(value: unknown): value is SearchDetails {
	if (!isRecord(value) || value.version !== 1 || typeof value.query !== "string"
		|| (value.status !== "running" && value.status !== "completed" && value.status !== "failed" && value.status !== "cancelled")
		|| !nonnegative(value.elapsedMs) || !count(value.resultCount) || !count(value.omitted)
		|| !optional(value.error, string) || !strings(value.degraded)) return false;
	return Array.isArray(value.engines) && value.engines.every((engine: unknown) => isRecord(engine)
		&& string(engine.id) && string(engine.label) && string(engine.status) && Object.hasOwn(ENGINE_LABEL, engine.status)
		&& optional(engine.elapsedMs, nonnegative) && optional(engine.resultCount, count) && optional(engine.reason, string))
		&& Array.isArray(value.hits) && value.hits.length === value.resultCount && value.hits.every((hit: unknown) => isRecord(hit)
			&& string(hit.title) && string(hit.url) && optional(hit.snippet, string) && optional(hit.publishedAt, string)
			&& optional(hit.publishedAtSource, (source) => source === "structured" || source === "estimated") && strings(hit.engines))
		&& Array.isArray(value.partialFailures) && value.partialFailures.every((failure: unknown) => isRecord(failure)
			&& string(failure.engine) && string(failure.reason));
}

function resultMarkdown(details: SearchDetails): string {
	const rows = [`查询：${markdownText(details.query)}`];
	for (const [index, hit] of details.hits.entries()) {
		rows.push("", `**${index + 1}. ${markdownText(hit.title)}**`, "", markdownText(hit.url));
		if (hit.snippet) rows.push("", markdownText(hit.snippet));
		if (hit.publishedAt) rows.push("", `发布日期：${markdownText(hit.publishedAt)}${hit.publishedAtSource === "estimated" ? "（估计）" : ""}`);
		if (hit.engines.length) rows.push("", `来源：${hit.engines.map(markdownText).join("、")}`);
	}
	if (details.omitted > 0) rows.push("", `另有 ${details.omitted} 条因输出上限未交付。`);
	return rows.join("\n");
}

function searchDiagnostics(details: SearchDetails, engines: SearchEngine[], names: string[]): StatusDiagnostic[] {
	const lines: StatusDiagnostic[] = [];
	if (details.error && details.status === "failed") lines.push({ text: details.error, tone: "error" });
	const reasons = new Map(details.partialFailures.map(({ engine, reason }) => [engine, oneLine(reason)]));
	for (const [index, engine] of engines.entries()) {
		const reason = oneLine(engine.reason ?? "") || reasons.get(engine.id);
		if (reason && (engine.status === "failed" || engine.status === "skipped")) {
			lines.push({ text: `${names[index]}：${reason}` });
		}
		reasons.delete(engine.id);
	}
	for (const [id, reason] of reasons) lines.push({ text: `${oneLine(id)}：${reason}` });
	for (const note of details.degraded) lines.push({ text: `降级：${note}` });
	return lines;
}

export const createWebSearchPresentation = createStatusPresentation(() => {
	const order = new Map<string, number>();
	let runningClocks = new Map<string, RunningClock>();
	return (result, frame, _theme, context) => {
		const { details } = result;
		if (!isSearchDetails(details)) return undefined;
		for (const { id } of details.engines) if (!order.has(id)) order.set(id, order.size);
		const engines = [...details.engines].sort((a, b) => order.get(a.id)! - order.get(b.id)!);
		const clocks = new Map<string, RunningClock>();
		if (frame.isPartial) {
			const now = Date.now();
			for (const engine of engines) {
				if (engine.status !== "running" || engine.elapsedMs === undefined) continue;
				const old = runningClocks.get(engine.id);
				// 展开/重绘可能重交同一个进度；不要重置仍在走的计时。
				clocks.set(engine.id, old?.elapsedMs === engine.elapsedMs ? old : { elapsedMs: engine.elapsedMs, observedAt: now });
			}
		}
		runningClocks = clocks;
		const names = engines.map((engine) => oneLine(engine.label) || oneLine(engine.id));
		const items: StatusItem[] = engines.map((engine, index) => {
			const clock = clocks.get(engine.id);
			return {
				key: engine.id,
				label: names[index]!,
				tone: engine.status,
				statusText: ENGINE_LABEL[engine.status],
				elapsedMs: clock ? clock.elapsedMs : engine.elapsedMs,
				...(clock ? { observedAt: clock.observedAt } : {}),
				...(engine.resultCount === undefined ? {} : { detail: `${engine.resultCount} 条` }),
			};
		});
		const failed = context.isError || details.status === "failed";
		const cancelled = !failed && details.status === "cancelled";
		const delivered = `${details.resultCount} 条`;
		const summary = failed ? { text: "搜索失败", compact: "失败" }
			: cancelled ? { text: "已取消" }
			: { text: `最终交付 ${delivered}`, compact: delivered };
		const hasResults = !failed && !cancelled && details.resultCount > 0;
		const clock = formatPanelDuration(details.elapsedMs);
		return {
			status: details.status,
			elapsedMs: details.elapsedMs,
			body: {
				intro: details.query,
				items,
				diagnostics: searchDiagnostics(details, engines, names),
				labelMaxWidth: 14,
				labelReserve: 10,
			},
			summary,
			result: hasResults ? {
				hasResults: true,
				title: `${ICON_WEB} Search 结果 · ${delivered} · ${ICON_CLOCK} ${clock}`,
				body: resultMarkdown(details),
			} : undefined,
		};
	};
});
