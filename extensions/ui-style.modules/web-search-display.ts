/** web-access 公开展示契约的适配器；工具块生命周期和结果弹窗仍由共享层处理。 */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { cleanText } from "./ansi.ts";
import { connectorLines } from "./connector-text.ts";
import type { ToolPanelOptions } from "./panel-kit.ts";
import { canOpenResultOverlay, showResultOverlay } from "./result-overlay.ts";
import { CachedView } from "./tail.ts";
import { formatPanelDuration } from "./text.ts";
import {
	contentWidthOf, ICON_CLOCK, ICON_WEB, PALETTE_BAD, PALETTE_OK, PALETTE_SEARCH_INACTIVE,
	PALETTE_TOOL_REGISTERED, RESET_FG, sgr,
} from "./theme.ts";

const ENGINE_STATUS = {
	pending: { label: "等待中", mark: "○", color: PALETTE_TOOL_REGISTERED },
	running: { label: "运行中", mark: "⠋", color: PALETTE_TOOL_REGISTERED },
	completed: { label: "完成", mark: "✓", color: PALETTE_OK },
	failed: { label: "失败", mark: "✗", color: PALETTE_BAD },
	skipped: { label: "已跳过", mark: "–", color: PALETTE_SEARCH_INACTIVE },
	cancelled: { label: "已取消", mark: "⊘", color: PALETTE_SEARCH_INACTIVE },
} as const;
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

type SearchEngine = {
	id: string; label: string; status: keyof typeof ENGINE_STATUS;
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

function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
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
	if (!record(value) || value.version !== 1 || typeof value.query !== "string"
		|| (value.status !== "running" && value.status !== "completed" && value.status !== "failed" && value.status !== "cancelled")
		|| !nonnegative(value.elapsedMs) || !count(value.resultCount) || !count(value.omitted)
		|| !optional(value.error, string) || !strings(value.degraded)) return false;
	return Array.isArray(value.engines) && value.engines.every((engine: unknown) => record(engine)
		&& string(engine.id) && string(engine.label) && string(engine.status) && Object.hasOwn(ENGINE_STATUS, engine.status)
		&& optional(engine.elapsedMs, nonnegative) && optional(engine.resultCount, count) && optional(engine.reason, string))
		&& Array.isArray(value.hits) && value.hits.length === value.resultCount && value.hits.every((hit: unknown) => record(hit)
			&& string(hit.title) && string(hit.url) && optional(hit.snippet, string) && optional(hit.publishedAt, string)
			&& optional(hit.publishedAtSource, (source) => source === "structured" || source === "estimated") && strings(hit.engines))
		&& Array.isArray(value.partialFailures) && value.partialFailures.every((failure: unknown) => record(failure)
			&& string(failure.engine) && string(failure.reason));
}

function oneLine(value: string): string { return cleanText(value).replace(/\s+/gu, " ").trim(); }
function markdownText(value: string): string { return oneLine(value).replace(/[\\`*_{}\[\]<>#|]/gu, "\\$&"); }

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

class SearchStatusView extends CachedView {
	private readonly details: SearchDetails;
	private readonly theme: Theme;
	private readonly expanded: boolean;
	private readonly spinning: boolean;
	private readonly clocks: ReadonlyMap<string, RunningClock>;

	constructor(details: SearchDetails, theme: Theme, expanded: boolean, clocks: ReadonlyMap<string, RunningClock>) {
		super();
		this.details = details;
		this.theme = theme;
		this.expanded = expanded;
		this.clocks = clocks;
		this.spinning = details.status === "running" && details.engines.some((engine) => engine.status === "running");
	}

	protected override cacheKey(now: number): string {
		return this.spinning ? String(this.tick(now)) : "";
	}

	protected renderLines(width: number): string[] {
		const { details, theme } = this;
		const names = details.engines.map((engine) => oneLine(engine.label) || oneLine(engine.id));
		const widest = names.reduce((max, name) => Math.max(max, visibleWidth(name)), 0);
		const nameWidth = Math.max(1, Math.min(14, contentWidthOf(width) - 10, widest));
		const rows = [theme.fg("text", oneLine(details.query)), ...details.engines.map((engine, index) => {
			const { mark, label, color } = ENGINE_STATUS[engine.status];
			const frame = this.spinning && engine.status === "running" ? SPINNER[this.tick(this.renderNow) % SPINNER.length] : mark;
			const name = truncateToWidth(names[index]!, nameWidth, "…");
			const running = this.clocks.get(engine.id);
			const elapsed = running ? running.elapsedMs + Math.max(0, this.renderNow - running.observedAt) : engine.elapsedMs;
			const time = elapsed === undefined ? "" : ` · ${ICON_CLOCK} ${formatPanelDuration(elapsed)}`;
			const hits = engine.resultCount === undefined ? "" : ` · ${engine.resultCount} 条`;
			return `${sgr(color)}${frame}${RESET_FG} ${name}${" ".repeat(nameWidth - visibleWidth(name))}  ${sgr(color)}${label}${RESET_FG}${time}${hits}`;
		})];
		const lines = connectorLines(rows, { width, wrap: false });
		if (this.expanded) {
			if (details.error && details.status === "failed") {
				lines.push(...connectorLines(oneLine(details.error), { width, useFirst: false, style: (line) => theme.fg("error", line) }));
			}
			const reasons = new Map(details.partialFailures.map(({ engine, reason }) => [engine, oneLine(reason)]));
			for (const [index, engine] of details.engines.entries()) {
				const reason = oneLine(engine.reason ?? "") || reasons.get(engine.id);
				if (reason && (engine.status === "failed" || engine.status === "skipped")) {
					lines.push(...connectorLines(`${names[index]}：${reason}`, { width, useFirst: false, style: (line) => theme.fg("muted", line) }));
				}
				reasons.delete(engine.id);
			}
			const extra = [...Array.from(reasons, ([id, reason]) => `${oneLine(id)}：${reason}`), ...details.degraded.map((note) => `降级：${oneLine(note)}`)];
			lines.push(...connectorLines(extra, { width, useFirst: false, style: (line) => theme.fg("muted", line) }));
		}
		return lines;
	}
}

export const createWebSearchPresentation: NonNullable<ToolPanelOptions["createPresentation"]> = () => {
	const order = new Map<string, number>();
	let runningClocks = new Map<string, RunningClock>();
	let overlayFailed = false;
	return (result, frame, theme, context) => {
		const { details } = result;
		if (!isSearchDetails(details) || (details.status === "running") !== frame.isPartial) return undefined;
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
		const body = new SearchStatusView({ ...details, engines }, theme, frame.expanded, clocks);
		if (frame.isPartial) return { body };

		const failed = context.isError || details.status === "failed";
		const cancelled = !failed && details.status === "cancelled";
		const hasResults = !failed && !cancelled && details.resultCount > 0;
		if (hasResults && (overlayFailed || !canOpenResultOverlay())) return undefined;
		const clock = formatPanelDuration(details.elapsedMs);
		const delivered = `${details.resultCount} 条`;
		const summary = failed ? { text: "搜索失败", compact: "失败" } : cancelled ? { text: "已取消" }
			: { text: `最终交付 ${delivered}`, compact: delivered };
		const action = hasResults ? { text: "[查看结果 ↗]", compact: "↗", open() {
			void showResultOverlay({ title: `${ICON_WEB} Search 结果 · ${delivered} · ${ICON_CLOCK} ${clock}`, body: resultMarkdown(details) })
				.catch(() => { overlayFailed = true; context.invalidate(); });
		} } : undefined;
		return { header: { clock, summary, action }, body };
	};
};
