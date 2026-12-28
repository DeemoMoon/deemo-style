/**
 * 子代理数据层（单代理）：只描述新版 subagent 扩展公开的 progress / result 形状，
 * 以及标题、状态行、底行、候选信息这些纯函数。并行 / 链式布局已删除。
 */

import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
	ICON_CLOCK,
	mixRgb,
	PALETTE_BAD,
	PALETTE_MUTED,
	PALETTE_OK,
	PALETTE_SEARCH_INACTIVE,
	PALETTE_TOOL_REGISTERED,
	PALETTE_WARN,
	RESET_FG,
	UI_INDENT,
	UI_INDENT_WIDTH,
	sgr,
} from "./theme.ts";
import type { Rgb } from "./theme.ts";
import { liveClockText, blockTitle } from "./block-clock.ts";
import type { BlockClock } from "./block-clock.ts";
import { loopFrame, shimmerFrame, spiralCometFrame } from "./motion.ts";
import { stripAnsi } from "./ansi.ts";
import { formatTokens } from "./text.ts";
import { hitRateText } from "./context-bar.ts";
import { isRecord } from "./pi-shapes.ts";
import { oneLine } from "./text-preview.ts";
import { shortenHome } from "./path-text.ts";
import { isPathTarget, targetText, toolDisplayName } from "./tool-target.ts";

// ---- 图标与常量 -------------------------------------------------------------

/** 子代理图标（Nerd Font）：标题与结果弹窗共用。 */
export const ICON_SUBAGENT = "\uF4BE";
/** token 输入/输出图标（与信息条一致）。 */
const ICON_TOKEN_IN = "\uF176";
const ICON_TOKEN_OUT = "\uF175";
const ICON_TIMER = ICON_CLOCK;

/** 子代理标题色（注册工具族色）。 */
export const ACCENT_SUBAGENT: Rgb = PALETTE_TOOL_REGISTERED;
const DIM_BLACK: Rgb = [0, 0, 0];
const MARK_DIM = 0.25;

/** 任务描述行颜色：暖黄向黑压暗一档（暗黄），与当前操作的亮黄箭头区分。 */
export const TASK_TEXT_RGB: Rgb = mixRgb(PALETTE_WARN, DIM_BLACK, MARK_DIM);
export const TASK_WRAP_OPEN = "「";
export const TASK_WRAP_CLOSE = "」";
/** 任务默认折叠时保留的行数（看头部，展开显示全文）。 */
export const TASK_PREVIEW_ROWS = 2;
/** 完成态结论保留的行数（看头部）。 */
export const RESULT_CONCLUSION_LINES = 4;

// ---- 数据形状（新版 subagent 扩展） -----------------------------------------

type SubagentFinalStatus = "completed" | "failed" | "cancelled" | "timed-out";
type SubagentPhase = "queued" | "preparing" | "creating-worktree" | "child" | "creating-candidate";

interface SubagentUsageLike {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cacheWrite1h?: number;
	reasoning?: number;
	imageOutput?: number;
	totalTokens: number;
	/** 0–1 小数；无可用输入时省略。 */
	cacheHitRate?: number;
	cost: {
		input: number;
		output: number;
		cacheRead: number;
		cacheWrite: number;
		total: number;
		totalFromProvider?: boolean;
	};
}

interface SubagentActivityLike {
	tool: string;
	target?: string;
}

export interface SubagentProgressLike {
	role: string;
	status: "queued" | "running";
	phase: SubagentPhase;
	model?: string;
	thinkingLevel?: string;
	current?: SubagentActivityLike;
	recent?: SubagentActivityLike & { status: "completed" | "failed" };
	usage?: SubagentUsageLike;
}

interface SubagentCandidateLike {
	commit: string;
	base: string;
	worktree: string;
}

export interface SubagentResultLike {
	role: string;
	status: SubagentFinalStatus;
	output?: string;
	reason?: string;
	model?: string;
	thinkingLevel?: string;
	usage?: SubagentUsageLike;
	worktree?: string;
	candidate?: SubagentCandidateLike;
}

type SubagentDetailsLike = SubagentProgressLike | SubagentResultLike;
interface SubagentArgsLike {
	role?: unknown;
	task?: unknown;
}

// ---- 校验 -------------------------------------------------------------------

function nonnegative(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function optionalString(value: unknown): boolean {
	return value === undefined || typeof value === "string";
}
function optionalNonnegative(value: unknown): boolean {
	return value === undefined || nonnegative(value);
}
function isUsage(value: unknown): value is SubagentUsageLike {
	if (!isRecord(value) || !nonnegative(value.input) || !nonnegative(value.output)
		|| !nonnegative(value.cacheRead) || !nonnegative(value.cacheWrite)
		|| !nonnegative(value.totalTokens) || !optionalNonnegative(value.cacheWrite1h)
		|| !optionalNonnegative(value.reasoning) || !optionalNonnegative(value.imageOutput)
		|| !(value.cacheHitRate === undefined
			|| (typeof value.cacheHitRate === "number" && Number.isFinite(value.cacheHitRate) && value.cacheHitRate >= 0 && value.cacheHitRate <= 1))) return false;
	const cost = value.cost;
	return isRecord(cost) && nonnegative(cost.input) && nonnegative(cost.output)
		&& nonnegative(cost.cacheRead) && nonnegative(cost.cacheWrite) && nonnegative(cost.total)
		&& (cost.totalFromProvider === undefined || typeof cost.totalFromProvider === "boolean");
}
function isActivity(value: unknown, statusRequired: boolean): boolean {
	return isRecord(value) && typeof value.tool === "string" && optionalString(value.target)
		&& (!statusRequired || value.status === "completed" || value.status === "failed");
}
function isProgress(value: Record<string, unknown>): boolean {
	if (typeof value.role !== "string"
		|| !optionalString(value.model) || !optionalString(value.thinkingLevel)
		|| (value.current !== undefined && !isActivity(value.current, false))
		|| (value.recent !== undefined && !isActivity(value.recent, true))
		|| (value.usage !== undefined && !isUsage(value.usage))) return false;
	if (value.status === "queued") {
		return value.phase === "queued" && value.current === undefined && value.recent === undefined;
	}
	if (value.status !== "running") return false;
	if (value.phase !== "preparing" && value.phase !== "creating-worktree"
		&& value.phase !== "child" && value.phase !== "creating-candidate") return false;
	return value.phase === "child" || (value.current === undefined && value.recent === undefined);
}
function isResult(value: Record<string, unknown>): boolean {
	if ((value.status !== "completed" && value.status !== "failed" && value.status !== "cancelled" && value.status !== "timed-out")
		|| typeof value.role !== "string"
		|| !optionalString(value.output) || !optionalString(value.reason)
		|| !optionalString(value.model) || !optionalString(value.thinkingLevel)
		|| !optionalString(value.worktree)
		|| (value.usage !== undefined && !isUsage(value.usage))) return false;
	if (value.candidate !== undefined) {
		const candidate = value.candidate;
		if (!isRecord(candidate) || typeof candidate.commit !== "string"
			|| typeof candidate.base !== "string" || typeof candidate.worktree !== "string") return false;
	}
	return true;
}

/** 只接受新版单代理 details；旧版 parallel/chain 或损坏数据交给文本回退。 */
export function isSubagentDetails(value: unknown): value is SubagentDetailsLike {
	if (!isRecord(value)) return false;
	return isProgress(value) || isResult(value);
}

export function isSubagentProgress(details: SubagentDetailsLike): details is SubagentProgressLike {
	return details.status === "queued" || details.status === "running";
}

export function roleFromArgs(args: unknown): string {
	const role = isRecord(args) ? args.role : undefined;
	return typeof role === "string" && role.trim() ? role.trim() : "scout";
}

export function taskFromArgs(args: unknown): string | undefined {
	const task = isRecord(args) ? args.task : undefined;
	return typeof task === "string" && task.trim() ? task : undefined;
}

// ---- 标题与状态标记 ---------------------------------------------------------

type StatusKind = "queued" | "running" | "ok" | "fail" | "cancelled";
export interface StatusMark {
	kind: StatusKind;
}

const MARK_COLORS: Record<StatusKind, Rgb> = {
	queued: mixRgb(PALETTE_TOOL_REGISTERED, DIM_BLACK, MARK_DIM),
	running: mixRgb(PALETTE_WARN, DIM_BLACK, MARK_DIM),
	ok: PALETTE_OK,
	fail: PALETTE_BAD,
	cancelled: mixRgb(PALETTE_SEARCH_INACTIVE, DIM_BLACK, MARK_DIM),
};

export function progressMark(progress: SubagentProgressLike): StatusMark {
	return { kind: progress.status === "queued" ? "queued" : "running" };
}

export function resultMark(result: SubagentResultLike): StatusMark {
	if (result.status === "completed") return { kind: "ok" };
	if (result.status === "cancelled") return { kind: "cancelled" };
	return { kind: "fail" };
}

function statusMarkGlyph(mark: StatusMark, now = Date.now(), startedAt?: number): string {
	if (mark.kind === "queued" || mark.kind === "running") return spiralCometFrame(now, startedAt);
	if (mark.kind === "cancelled") return "⊗";
	return mark.kind === "ok" ? "✔" : "✘";
}

function statusMarkTextFor(mark: StatusMark, glyph: string): string {
	return ` · ${sgr(MARK_COLORS[mark.kind])}${glyph}${RESET_FG}`;
}

export function statusMarkText(mark: StatusMark, now = Date.now(), startedAt?: number): string {
	return statusMarkTextFor(mark, statusMarkGlyph(mark, now, startedAt));
}

function timerSuffix(clock: BlockClock, now: number): string {
	const elapsed = liveClockText(clock, now);
	return elapsed === undefined ? "" : ` · ${ICON_TIMER} ${elapsed}`;
}

/** 标题渲染素材：每帧取一次，缓存键与窄宽排版共用同一份，避免重复取数。 */
export interface SubagentTitleData {
	head: string;
	rolePart: string;
	timerPart: string;
	mark: StatusMark;
	glyph: string;
	shimmering: boolean;
	startedAt?: number;
	now: number;
	cacheKey: string;
}

export function subagentTitleData(
	role: string,
	mark: StatusMark,
	clock: BlockClock,
	running: boolean,
	now = Date.now(),
): SubagentTitleData {
	const head = `${ICON_SUBAGENT} 子代理`;
	const rolePart = role ? ` · ${role}` : "";
	const timerPart = timerSuffix(clock, now);
	const glyph = statusMarkGlyph(mark, now, clock.startedAt);
	const shimmering = running && mark.kind === "running";
	const frame = shimmering ? shimmerFrame(clock.startedAt, now) : 0;
	return {
		head,
		rolePart,
		timerPart,
		mark,
		glyph,
		shimmering,
		...(clock.startedAt === undefined ? {} : { startedAt: clock.startedAt }),
		now,
		cacheKey: [head, rolePart, timerPart, mark.kind, glyph, shimmering ? 1 : 0, frame].join("\u0000"),
	};
}

function titleBase(data: SubagentTitleData): string {
	return `${data.head}${data.rolePart}${data.timerPart}`;
}

function renderTitleContent(data: SubagentTitleData, base: string, actionText?: string): string {
	const markPlain = ` · ${data.glyph}`;
	const title = data.shimmering
		? blockTitle({
			label: `${base}${markPlain}`,
			accent: ACCENT_SUBAGENT,
			running: true,
			startedAt: data.startedAt,
			now: data.now,
		})
		: `${blockTitle({ label: base, accent: ACCENT_SUBAGENT, running: false })}${statusMarkTextFor(data.mark, data.glyph)}`;
	return actionText === undefined
		? title
		: `${title}${sgr(ACCENT_SUBAGENT)} · ${actionText}${RESET_FG}`;
}

export interface SubagentTitleLayout {
	line: string;
	actionRange?: { start: number; end: number };
}

const RESULT_ACTION_FULL = "[查看结果 ↗]";
const RESULT_ACTION_COMPACT = "↗";

function actionRangeOf(line: string, actionText: string): { start: number; end: number } {
	const end = visibleWidth(stripAnsi(line));
	return { start: end - visibleWidth(actionText), end };
}

/**
 * 带宽度降级的标题排版：块缩进、状态标与「查看结果」入口同源产出。
 * 窄宽先把标题主体缩到能容下状态标与紧凑入口 `↗` 的最小预算；再窄才省略入口。
 */
export function layoutSubagentTitle(
	data: SubagentTitleData,
	options: { width: number; showResult?: boolean },
): SubagentTitleLayout {
	const width = Math.max(1, options.width);
	if (width <= UI_INDENT_WIDTH) return { line: truncateToWidth(UI_INDENT, width, "") };
	const innerWidth = width - UI_INDENT_WIDTH;
	const fullBase = titleBase(data);
	const noTimer = `${data.head}${data.rolePart}`;
	const markWidth = visibleWidth(` · ${data.glyph}`);
	const suffixWidth = (actionText?: string): number =>
		markWidth + (actionText === undefined ? 0 : visibleWidth(` · ${actionText}`));

	const place = (base: string, actionText?: string): SubagentTitleLayout | undefined => {
		if (visibleWidth(base) + suffixWidth(actionText) > innerWidth) return undefined;
		const line = UI_INDENT + renderTitleContent(data, base, actionText);
		return actionText === undefined
			? { line }
			: { line, actionRange: actionRangeOf(line, actionText) };
	};
	/** 同预算降级：完整 base → 去计时 → 截短，入口文本只决定预算。 */
	const degrade = (actionText?: string): SubagentTitleLayout | undefined => {
		let picked = place(fullBase, actionText);
		if (!picked && noTimer !== fullBase) picked = place(noTimer, actionText);
		if (!picked) {
			const budget = innerWidth - suffixWidth(actionText);
			if (budget >= 1) {
				const shortened = truncateToWidth(noTimer, budget, "…");
				if (visibleWidth(shortened) <= budget) picked = place(shortened, actionText);
			}
		}
		return picked;
	};

	let picked = options.showResult === true
		? (place(fullBase, RESULT_ACTION_FULL) ?? degrade(RESULT_ACTION_COMPACT))
		: undefined;
	if (!picked) picked = degrade();
	if (picked) return picked;
	return { line: truncateToWidth(UI_INDENT + renderTitleContent(data, fullBase), width, "…") };
}

// ---- 运行中状态行 -----------------------------------------------------------

interface SubagentStatusRow {
	mark: string;
	color: Rgb;
	text: string;
}

/**
 * 路径目标排版：正常预算用 targetText（home 缩写 + `…/` 保末尾段）；
 * 极窄到 last segment 都放不下时，用 `…` 加 basename 后缀，始终左省略保尾、不超 budget。
 */
function formatPathTarget(raw: string, budget: number): string {
	const normalized = shortenHome(raw).replace(/\\/gu, "/");
	if (visibleWidth(normalized) <= budget) return normalized;
	const viaTarget = targetText({ kind: "path", text: raw }, budget) ?? "";
	if (viaTarget.startsWith("…") && visibleWidth(viaTarget) <= budget) return viaTarget;
	const parts = normalized.split("/").filter(Boolean);
	const base = parts[parts.length - 1] ?? normalized;
	const avail = Math.max(0, budget - visibleWidth("…"));
	const chars = Array.from(base);
	let used = 0;
	let keepFrom = chars.length;
	for (let i = chars.length - 1; i >= 0; i -= 1) {
		const w = visibleWidth(chars[i]!);
		if (used + w > avail) break;
		used += w;
		keepFrom = i;
	}
	const tail = chars.slice(keepFrom).join("");
	return `…${tail}`;
}

function formatActivityTarget(tool: string, raw: string, budget: number): string {
	if (!isPathTarget(tool, raw)) return targetText({ kind: "text", text: raw }, budget) ?? "";
	if (budget >= Number.MAX_SAFE_INTEGER / 2) return shortenHome(raw);
	return formatPathTarget(raw, budget);
}

function activityRowText(mark: string, label: string, activity: SubagentActivityLike, contentWidth: number | undefined): string {
	const name = oneLine(toolDisplayName(activity.tool));
	const head = `${label}：${name}`;
	const maxTextWidth = contentWidth === undefined ? Number.MAX_SAFE_INTEGER : contentWidth - visibleWidth(mark) - 1;
	if (maxTextWidth <= 0) return "";
	const raw = activity.target === undefined ? "" : oneLine(activity.target);
	const budget = maxTextWidth - visibleWidth(head) - 3;
	if (!raw || budget <= 0) return truncateToWidth(head, Math.max(1, maxTextWidth), "…");
	const target = formatActivityTarget(activity.tool, raw, budget);
	const full = target ? `${head} · ${target}` : head;
	return contentWidth === undefined ? full : truncateToWidth(full, Math.max(1, maxTextWidth), "…");
}

/** contentWidth：可选，mark + 空格 + 正文的可见宽度预算；给了就按预算缩短目标。 */
export function progressRows(progress: SubagentProgressLike, now = Date.now(), contentWidth?: number): SubagentStatusRow[] {
	const warn: Rgb = PALETTE_WARN;
	if (progress.phase === "queued") return [{ mark: spiralCometFrame(now), color: PALETTE_TOOL_REGISTERED, text: "排队中" }];
	const loop = loopFrame(now);
	if (progress.phase === "preparing") return [{ mark: loop, color: warn, text: "准备子 Pi" }];
	if (progress.phase === "creating-worktree") return [{ mark: loop, color: warn, text: "创建 worktree" }];
	if (progress.phase === "creating-candidate") return [{ mark: loop, color: warn, text: "生成候选提交" }];
	const rows: SubagentStatusRow[] = [];
	if (progress.current) {
		rows.push({ mark: loop, color: warn, text: activityRowText(loop, "当前", progress.current, contentWidth) });
	} else rows.push({ mark: loop, color: warn, text: "等待子 Pi" });
	if (progress.recent) {
		const done = progress.recent.status === "completed";
		rows.push({
			mark: done ? "✔" : "✘",
			color: done ? PALETTE_OK : PALETTE_BAD,
			text: activityRowText(done ? "✔" : "✘", "最近", progress.recent, contentWidth),
		});
	}
	return rows;
}

// ---- 底行与结果 -------------------------------------------------------------

/**
 * 底行：输入/输出 token · 模型 · 思考档 · 缓存命中率；展开追加总量与费用。
 * 给了 maxWidth（返回文本的可见宽度上限）时按「先丢费用/总量 → 丢思考档 → 缩模型名 → 丢模型名」
 * 的顺序让位，保证 token 与命中率不被长模型名挤掉。
 */
export function subagentFooterText(
	usage: SubagentUsageLike | undefined,
	model: string | undefined,
	thinkingLevel: string | undefined,
	expanded = false,
	maxWidth?: number,
): string {
	const muted = (text: string): string => `${sgr(PALETTE_MUTED)}${text}${RESET_FG}`;
	const join = (items: readonly string[]) => items.map(muted).join(muted(" · "));
	const tokens: string[] = usage
		? [`${ICON_TOKEN_IN} ${formatTokens(usage.input)}`, `${ICON_TOKEN_OUT} ${formatTokens(usage.output)}`]
		: [];
	const tail: string[] = [];
	if (usage) {
		const rate = usage.cacheHitRate === undefined ? undefined : usage.cacheHitRate * 100;
		tail.push(hitRateText(rate));
	}
	const extras: string[] = expanded && usage
		? [`总 ${formatTokens(usage.totalTokens)} tok`, `费用 $${usage.cost.total.toFixed(4)}`]
		: [];
	const modelFull = model ? oneLine(model) : undefined;
	const modelShort = modelFull && modelFull.includes("/") ? modelFull.slice(modelFull.lastIndexOf("/") + 1) : modelFull;
	const thinking = thinkingLevel ? oneLine(thinkingLevel) : undefined;

	const candidates: string[][] = [
		[...tokens, ...(modelFull ? [modelFull] : []), ...(thinking ? [thinking] : []), ...tail, ...extras],
		[...tokens, ...(modelFull ? [modelFull] : []), ...(thinking ? [thinking] : []), ...tail],
		[...tokens, ...(modelFull ? [modelFull] : []), ...tail],
		[...tokens, ...(modelShort ? [modelShort] : []), ...tail],
		[...tokens, ...tail],
	];
	if (maxWidth === undefined) return join(candidates[0] ?? []);
	const picked = candidates.find((items) => visibleWidth(join(items)) <= maxWidth) ?? candidates[candidates.length - 1]!;
	return truncateToWidth(join(picked), Math.max(0, maxWidth), "…");
}

export function resultText(result: SubagentResultLike): string {
	const text = [result.reason, result.output]
		.filter((value): value is string => typeof value === "string" && value.trim() !== "")
		.join("\n")
		.trim();
	return text || "(无输出)";
}

export function candidateLine(candidate: SubagentCandidateLike, expanded = false): string {
	const commit = expanded ? candidate.commit : candidate.commit.slice(0, 8);
	const base = expanded ? candidate.base : candidate.base.slice(0, 8);
	return `候选提交 ${commit} · 基于 ${base}（未应用）`;
}
