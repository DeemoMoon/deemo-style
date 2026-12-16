/** web-access 抓取展示契约的适配器；共享状态层负责状态行、标题摘要和结果入口。 */
import { cleanText } from "./ansi.ts";
import { isRecord } from "./pi-shapes.ts";
import { createStatusPresentation, type StatusDiagnostic, type StatusItem } from "./status-display.ts";
import { formatPanelDuration } from "./text.ts";
import { markdownText } from "./text-preview.ts";
import { ICON_CLOCK, ICON_WEB } from "./theme.ts";

type FetchStatus = "running" | "completed" | "failed" | "cancelled";
type FetchPageStatus = "pending" | "running" | "completed" | "failed" | "cancelled";
type FetchAttempt = { engine: string; result: string; reason?: string };
interface FetchPage {
	url: string;
	status: FetchPageStatus;
	activeEngine?: string;
	finalUrl?: string;
	title?: string;
	content?: string;
	truncated?: boolean;
	totalChars?: number;
	cappedByProvider?: boolean;
	engine?: string;
	cached?: boolean;
	omitted?: true;
	cachedChars?: number;
	reason?: string;
	attempts: FetchAttempt[];
}
interface FetchDetails {
	version: 1;
	maxChars: number;
	status: FetchStatus;
	pages: FetchPage[];
	degraded: string[];
	elapsedMs: number;
	omitted: number;
	invalid?: { reason: string; fix: string };
}

function nonnegative(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function optionalString(value: unknown): boolean {
	return value === undefined || typeof value === "string";
}
function optionalBoolean(value: unknown): boolean {
	return value === undefined || typeof value === "boolean";
}
function optionalNonnegative(value: unknown): boolean {
	return value === undefined || nonnegative(value);
}
function isAttempt(value: unknown): boolean {
	return isRecord(value) && typeof value.engine === "string" && typeof value.result === "string" && optionalString(value.reason);
}
function isPage(value: unknown): boolean {
	return isRecord(value)
		&& typeof value.url === "string"
		&& typeof value.status === "string"
		&& (value.status === "pending" || value.status === "running" || value.status === "completed" || value.status === "failed" || value.status === "cancelled")
		&& optionalString(value.activeEngine) && optionalString(value.finalUrl) && optionalString(value.title)
		&& optionalString(value.content) && optionalBoolean(value.truncated) && optionalNonnegative(value.totalChars)
		&& optionalBoolean(value.cappedByProvider) && optionalString(value.engine) && optionalBoolean(value.cached)
		&& (value.omitted === undefined || value.omitted === true) && optionalNonnegative(value.cachedChars)
		&& optionalString(value.reason) && Array.isArray(value.attempts) && value.attempts.every(isAttempt);
}

/** 只校验本视图实际消费的 v1 字段；未知版本、旧记录和损坏数据交给原文本回退。 */
function isFetchDetails(value: unknown): value is FetchDetails {
	if (!isRecord(value) || value.version !== 1 || !nonnegative(value.maxChars)
		|| (value.status !== "running" && value.status !== "completed" && value.status !== "failed" && value.status !== "cancelled")
		|| !Array.isArray(value.pages) || !value.pages.every(isPage)
		|| !Array.isArray(value.degraded) || !value.degraded.every((note) => typeof note === "string")
		|| !nonnegative(value.elapsedMs) || !nonnegative(value.omitted) || !Number.isInteger(value.omitted)) return false;
	return value.invalid === undefined || (isRecord(value.invalid)
		&& typeof value.invalid.reason === "string" && typeof value.invalid.fix === "string");
}

function pageStatusText(page: FetchPage): string {
	switch (page.status) {
		case "pending": return "等待";
		case "running": return page.activeEngine ? `${page.activeEngine} 抓取中` : "抓取中";
		case "completed": return page.cached ? "缓存" : "完成";
		case "failed": return "抓取失败";
		case "cancelled": return "已取消";
	}
}

function pageDetail(page: FetchPage): string | undefined {
	if (page.status !== "completed") return undefined;
	if (page.omitted) return "已省略（总预算）";
	const parts: string[] = [];
	if (page.engine) parts.push(page.engine);
	if (page.content !== undefined) parts.push(`${page.content.length} 字符`);
	return parts.length === 0 ? undefined : parts.join(" · ");
}

function fetchDiagnostics(details: FetchDetails): StatusDiagnostic[] {
	const lines: StatusDiagnostic[] = [];
	if (details.invalid) {
		lines.push({ text: details.invalid.reason, tone: "error" });
		lines.push({ text: `修复：${details.invalid.fix}` });
	}
	for (const page of details.pages) {
		if (page.title) lines.push({ text: `${page.url} 标题：${page.title}` });
		if (page.finalUrl && page.finalUrl !== page.url) lines.push({ text: `${page.url} 最终地址：${page.finalUrl}` });
		if (page.reason && (page.status === "failed" || page.status === "cancelled" || page.omitted)) {
			lines.push({ text: `${page.url}：${page.reason}` });
		}
		if (page.truncated) {
			lines.push({ text: `${page.url}：已截断${page.totalChars === undefined ? "" : `（原始 ${page.totalChars} 字符）`}` });
		}
		if (page.attempts.length > 0) {
			const attempts = page.attempts.map((attempt) => `${attempt.engine} ${attempt.result}${attempt.reason ? `（${attempt.reason}）` : ""}`).join("；");
			lines.push({ text: `${page.url} 尝试：${attempts}` });
		}
	}
	for (const note of details.degraded) lines.push({ text: `降级：${note}` });
	return lines;
}

function resultMarkdown(pages: readonly FetchPage[]): string {
	const rows: string[] = [];
	for (const [index, page] of pages.filter((item) => item.content !== undefined).entries()) {
		rows.push(`**${index + 1}. ${markdownText(page.title || page.url)}**`, "");
		rows.push(`最终 URL：${markdownText(page.finalUrl ?? page.url)}`, "");
		const meta = [
			page.cached ? "来源：缓存" : page.engine ? `来源：${markdownText(page.engine)}` : undefined,
			page.truncated ? `已截断${page.totalChars === undefined ? "" : `（原始 ${page.totalChars} 字符）`}` : undefined,
		].filter(Boolean);
		if (meta.length > 0) rows.push(meta.join(" · "), "");
		rows.push(cleanText(page.content ?? "").replace(/\n+$/u, ""), "");
	}
	const omitted = pages.filter((page) => page.omitted).length;
	if (omitted > 0) rows.push(`另有 ${omitted} 页因总预算未交付。`);
	return rows.join("\n").replace(/\n+$/u, "");
}

export const createWebFetchPresentation = createStatusPresentation(() => {
	const order = new Map<string, number>();
	return (result, _frame, _theme, context) => {
		const { details } = result;
		if (!isFetchDetails(details) || details.pages.length === 0) return undefined;
		for (const page of details.pages) if (!order.has(page.url)) order.set(page.url, order.size);
		const pages = [...details.pages].sort((a, b) => order.get(a.url)! - order.get(b.url)!);
		const items: StatusItem[] = pages.map((page) => {
			const detail = pageDetail(page);
			return {
				key: page.url,
				label: page.url,
				tone: page.status,
				statusText: pageStatusText(page),
				...(detail === undefined ? {} : { detail }),
			};
		});
		const delivered = pages.filter((page) => page.content !== undefined).length;
		const failedPages = pages.filter((page) => page.status === "failed").length;
		const omitted = pages.filter((page) => page.omitted).length;
		const failed = context.isError || details.status === "failed";
		const cancelled = !failed && details.status === "cancelled";
		const summary = failed ? { text: "抓取失败", compact: "失败" }
			: cancelled ? { text: "已取消" }
			: {
				text: [`交付 ${delivered} 页`, failedPages > 0 ? `${failedPages} 页失败` : undefined, omitted > 0 ? `${omitted} 页省略` : undefined]
					.filter(Boolean).join(" · "),
				compact: `${delivered} 页`,
			};
		const hasResults = !failed && !cancelled && details.status === "completed" && delivered > 0;
		const clock = formatPanelDuration(details.elapsedMs);
		return {
			status: details.status,
			elapsedMs: details.elapsedMs,
			body: {
				items,
				diagnostics: fetchDiagnostics({ ...details, pages }),
				labelMaxWidth: 36,
				labelReserve: 18,
			},
			summary,
			result: hasResults ? {
				hasResults: true,
				title: `${ICON_WEB} Fetch 结果 · 交付 ${delivered} 页 · ${ICON_CLOCK} ${clock}`,
				body: resultMarkdown(pages),
			} : undefined,
		};
	};
});
